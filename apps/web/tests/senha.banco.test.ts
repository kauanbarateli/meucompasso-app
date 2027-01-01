import { createHash } from "node:crypto";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { POST as conferir } from "../app/api/conferir-recuperacao/route.ts";
import { POST as confirmarEmail } from "../app/api/confirmar-email/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { POST as redefinir } from "../app/api/nova-senha/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { POST as trocarEmail } from "../app/api/trocar-email/route.ts";
import { POST as trocar } from "../app/api/trocar-senha/route.ts";
import { GET as oauthGet, POST as oauthPost } from "../app/oauth/[...caminho]/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const SENHA = "trilha-sintetica-original";
const NOVA = "trilha-sintetica-diferente";
const emailNovo = () => `${crypto.randomUUID()}@exemplo.invalid`;

function enviar(
  rota: (pedido: Request) => Promise<Response>,
  caminho: string,
  dados: object,
  cabecalhos: Record<string, string> = {},
) {
  return rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json", ...cabecalhos },
      body: JSON.stringify(dados),
    }),
  );
}

async function conta(confirmada = true) {
  const email = emailNovo();
  const resposta = await enviar(cadastrar, "conta", {
    nome: "Pessoa sintética",
    email,
    senha: SENHA,
    fuso: "UTC",
    aceite: textosAtuais(),
  });
  expect(resposta.status).toBe(200);
  const { data } = await resposta.json();
  if (confirmada) {
    await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
      data.conta,
    ]);
  }
  const cookie = resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  return { email, cabecalhos: { cookie, "x-app-account": data.conta } };
}

const pedir = (email: string) => enviar(recuperar, "recuperar-senha", { email });
const caixa = async (email: string) => {
  await montagem().assentarEntregas();
  return (montagem().caixaDeEmail?.retirar(email) ?? []).filter(
    (mensagem) => mensagem.tipo !== "confirmacao",
  );
};
const definir = (token: string, senha = NOVA) => enviar(redefinir, "nova-senha", { token, senha });
const logar = (email: string, senha: string) => enviar(entrar, "entrar", { email, senha });
const lerCookies = (resposta: Response) =>
  resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");

async function obterLink(email: string) {
  expect((await pedir(email)).status).toBe(200);
  const [mensagem] = await caixa(email);
  expect(mensagem?.tipo).toBe("recuperacao");
  if (mensagem?.tipo !== "recuperacao") throw new Error("Link não recebido.");
  const url = new URL(mensagem.link);
  expect([url.origin, url.pathname, url.search]).toEqual([ORIGEM, "/nova-senha", ""]);
  expect(url.hash.length).toBeGreaterThan(1);
  return url.hash.slice(1);
}

it("recuperação responde igual e separa os links de senha e de endereço pendente", async () => {
  const [confirmada, pendente] = await Promise.all([conta(), conta(false)]);
  const ausente = emailNovo();
  const respostas = await Promise.all([confirmada.email, pendente.email, ausente].map(pedir));
  expect(respostas.map((r) => [r.status, r.headers.get("cache-control")])).toEqual([
    [200, "no-store"],
    [200, "no-store"],
    [200, "no-store"],
  ]);
  const corpos = await Promise.all(respostas.map((r) => r.text()));
  expect(new Set(corpos).size).toBe(1);
  expect((await caixa(confirmada.email)).map((m) => m.tipo)).toEqual(["recuperacao"]);
  expect(await caixa(ausente)).toEqual([]);
  expect((await caixa(pendente.email)).map((m) => m.tipo)).toEqual(["disputa"]);
});

it("quem tem a senha não segura o aviso nem a recuperação do dono", async () => {
  const { email, cabecalhos } = await conta();
  for (let n = 0; n < 5; n++) await obterLink(email);

  const troca = await enviar(
    trocar,
    "trocar-senha",
    { senhaAtual: SENHA, senha: NOVA },
    cabecalhos,
  );

  expect(troca.status).toBe(200);
  expect((await caixa(email)).map((m) => m.tipo)).toEqual(["senha_trocada"]);
  await obterLink(email);
});

it("a recuperação responde antes de qualquer trabalho, com conta ou sem ela", async () => {
  const { email } = await conta();
  const { senhas } = montagem().identidade;
  const emitir = senhas.emitirRecuperacao.bind(senhas);
  const liberar = Promise.withResolvers<void>();
  const emissao = vi
    .spyOn(senhas, "emitirRecuperacao")
    .mockImplementation(async (...pedido) => liberar.promise.then(() => emitir(...pedido)));
  try {
    const respostas = [await pedir(email), await pedir(emailNovo())];

    expect(respostas.map((r) => r.status)).toEqual([200, 200]);
    expect(await respostas[0]?.json()).toEqual(await respostas[1]?.json());
  } finally {
    liberar.resolve();
    expect((await caixa(email)).map((m) => m.tipo)).toEqual(["recuperacao"]);
    emissao.mockRestore();
  }
});

it("a entrega não usa o conjunto de conexões que atende as pessoas", async () => {
  await montagem().assentarEntregas();
  const conexoes = montagem().banco.conexoes;
  const tomada = vi.spyOn(conexoes, "connect");
  const consulta = vi.spyOn(conexoes, "query");
  try {
    await montagem().despacharEmails();

    expect(tomada).not.toHaveBeenCalled();
    expect(consulta).not.toHaveBeenCalled();
  } finally {
    tomada.mockRestore();
    consulta.mockRestore();
  }
});

it("dez pedidos sem sessão não tiram a recuperação da dona: passado o teto, ela espaça", {
  timeout: 60_000,
}, async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const inicio = Date.now();
  const aos = (minutos: number) => vi.setSystemTime(inicio + minutos * 60_000);
  const { email, cabecalhos } = await conta();
  const recebe = async () => {
    await pedir(email);
    return (await caixa(email)).map((m) => m.tipo);
  };
  for (const minuto of [0, 61]) {
    aos(minuto);
    for (let n = 0; n < 5; n++) await recebe();
  }
  aos(62);
  const troca = await enviar(
    trocar,
    "trocar-senha",
    { senhaAtual: SENHA, senha: NOVA },
    cabecalhos,
  );
  expect(troca.status).toBe(200);
  expect((await caixa(email)).map((m) => m.tipo)).toEqual(["senha_trocada"]);

  // Logo depois do teto, espera a vaga de uma hora.
  aos(66);
  expect(await recebe()).toEqual([]);
  for (const minuto of [126, 6 * 60, 12 * 60, 23 * 60]) {
    aos(minuto);
    expect(await recebe()).toEqual(["recuperacao"]);
  }
});

it("o teto diário não impede a disputa do endereço por confirmar", {
  timeout: 60_000,
}, async () => {
  const { email } = await conta(false);
  await caixa(email);
  const inicio = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  const pedirEDrenar = async () => {
    expect((await pedir(email)).status).toBe(200);
    return (await caixa(email)).map((mensagem) => mensagem.tipo);
  };
  for (const hora of [0, 1.02, 2.04, 3.06]) {
    vi.setSystemTime(inicio + hora * 60 * 60_000);
    for (let n = 0; n < 3; n++) {
      const enviada = hora < 3 || n === 0;
      expect(await pedirEDrenar()).toEqual(enviada ? ["disputa"] : []);
    }
  }
  for (const hora of [4.2, 8, 12, 20, 24.2]) {
    vi.setSystemTime(inicio + hora * 60 * 60_000);
    expect(await pedirEDrenar()).toEqual(["disputa"]);
  }
});

it("uma fila de pedidos anônimos não atrasa o aviso de segurança", async () => {
  const { email, cabecalhos } = await conta();
  await montagem().assentarEntregas();
  const liberar = Promise.withResolvers<void>();
  const emissao = vi
    .spyOn(montagem().identidade.senhas, "emitirRecuperacao")
    .mockImplementation(async () => liberar.promise.then(() => null));
  try {
    // A primeira procura fica presa, e as demais na fila atrás dela.
    for (let n = 0; n < 3; n++) await pedir(emailNovo());
    const troca = await enviar(
      trocar,
      "trocar-senha",
      { senhaAtual: SENHA, senha: NOVA },
      cabecalhos,
    );
    expect(troca.status).toBe(200);

    await vi.waitFor(() =>
      expect(montagem().caixaDeEmail?.retirar(email)?.[0]?.tipo).toBe("senha_trocada"),
    );
  } finally {
    liberar.resolve();
    await montagem().assentarEntregas();
    emissao.mockRestore();
  }
});

it("o link de recuperação autoriza só sua conta mesmo com outra sessão aberta", async () => {
  const a = await conta();
  const b = await conta();
  const tokenDeB = await obterLink(b.email);
  const conferirDeB = await enviar(
    conferir,
    "conferir-recuperacao",
    { token: tokenDeB },
    a.cabecalhos,
  );
  expect(conferirDeB.status).toBe(200);
  const resposta = await enviar(
    redefinir,
    "nova-senha",
    { token: tokenDeB, senha: NOVA },
    a.cabecalhos,
  );
  expect(resposta.status).toBe(200);
  expect((await consultarConta(a.cabecalhos)).status).toBe(200);
  expect((await logar(a.email, SENHA)).status).toBe(200);
  expect((await logar(b.email, SENHA)).status).toBe(401);
  expect((await logar(b.email, NOVA)).status).toBe(200);
  expect(
    (await enviar(conferir, "conferir-recuperacao", { token: tokenDeB }, a.cabecalhos)).status,
  ).toBe(410);
});

it("o mesmo link só troca a senha uma vez, mesmo com dois pedidos juntos", async () => {
  const { email } = await conta();
  const token = await obterLink(email);
  expect((await definir(token, "12345678")).status).toBe(400);
  const respostas = await Promise.all([definir(token), definir(token)]);
  expect(respostas.map((r) => r.status).sort()).toEqual([200, 410]);
  expect((await definir(token)).status).toBe(410);
  expect((await logar(email, SENHA)).status).toBe(401);
  expect((await logar(email, NOVA)).status).toBe(200);
});

/** A entrega usa o maior relógio; a prova parte do prazo que ela gravou no banco. */
async function vencimentoDoLink(token: string) {
  const resumo = createHash("sha256").update(token).digest("base64url");
  const [linha] = await ambiente.comoAdmin<{ expires_at: Date }>(
    "SELECT expires_at FROM identity.password_recovery WHERE token_hash = $1",
    [resumo],
  );
  if (!linha) throw new Error("Link sintético não encontrado.");
  return linha.expires_at.getTime();
}

it("um link ainda troca a senha aos 59 minutos da entrega", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { email } = await conta();
  const token = await obterLink(email);
  const vencimento = await vencimentoDoLink(token);
  vi.setSystemTime(vencimento - 60_000);
  expect((await definir(token)).status).toBe(200);
  expect((await logar(email, NOVA)).status).toBe(200);
});

it("um link vence depois de uma hora da entrega", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { email } = await conta();
  const token = await obterLink(email);
  const vencimento = await vencimentoDoLink(token);
  vi.setSystemTime(vencimento + 1_000);
  expect((await definir(token)).status).toBe(410);
  expect((await logar(email, SENHA)).status).toBe(200);
});

it("troca na conta pede a senha atual e aplica as regras da criação de conta", async () => {
  const { email, cabecalhos } = await conta();
  const mudar = (senhaAtual: string, senha: string, headers = cabecalhos) =>
    enviar(trocar, "trocar-senha", { senhaAtual, senha }, headers);
  expect(
    (await mudar(SENHA, NOVA, { ...cabecalhos, "x-app-account": crypto.randomUUID() })).status,
  ).toBe(401);
  expect((await mudar("senha incorreta", NOVA)).status).toBe(403);
  expect((await mudar(SENHA, "12345678")).status).toBe(400);
  expect((await mudar(SENHA, NOVA)).status).toBe(200);
  expect((await logar(email, SENHA)).status).toBe(401);
  expect((await logar(email, NOVA)).status).toBe(200);
});

it("entrada recusa e-mail ausente e senha errada com a mesma mensagem", async () => {
  const { email } = await conta();
  const respostas = await Promise.all([logar(email, NOVA), logar(emailNovo(), NOVA)]);
  expect(respostas.map((r) => r.status)).toEqual([401, 401]);
  const corpos = await Promise.all(respostas.map((r) => r.json()));
  expect(corpos).toEqual(
    Array(2).fill({
      error: {
        code: "sem_sessao",
        message: "E-mail ou senha incorretos.",
      },
    }),
  );
});

const consultarConta = (cabecalhos: Record<string, string>) =>
  montagem().api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/minhaConta`, {
      headers: cabecalhos,
    }),
  );

it.each(["troca", "recuperação"])(
  "encerra todas as sessões antigas e avisa por e-mail na %s",
  async (via) => {
    const { email, cabecalhos } = await conta();
    const outra = await logar(email, SENHA);
    const cookie = outra.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    const outraSessao = { ...cabecalhos, cookie };
    const pessoaB = await conta();
    expect((await consultarConta(outraSessao)).status).toBe(200);
    const resposta =
      via === "troca"
        ? await enviar(trocar, "trocar-senha", { senhaAtual: SENHA, senha: NOVA }, cabecalhos)
        : await definir(await obterLink(email));

    expect(resposta.status).toBe(200);
    expect((await consultarConta(outraSessao)).status).toBe(401);
    expect((await consultarConta(cabecalhos)).status).toBe(401);
    if (via === "troca") {
      const novo = lerCookies(resposta);
      expect(resposta.headers.getSetCookie()).toHaveLength(1);
      expect(novo !== cabecalhos.cookie).toBe(true);
      expect((await consultarConta({ ...cabecalhos, cookie: novo })).status).toBe(200);
    } else {
      expect(resposta.headers.getSetCookie()).toHaveLength(0);
    }
    expect((await consultarConta(pessoaB.cabecalhos)).status).toBe(200);
    expect(await caixa(email)).toEqual([
      {
        tipo: "senha_trocada",
        para: email,
        assunto: expect.any(String),
        texto: expect.not.stringContaining(NOVA),
      },
    ]);
    expect(await caixa(pessoaB.email)).toEqual([]);
  },
);

it("a troca de senha de e-mail pendente não envia mensagem", async () => {
  const { email, cabecalhos } = await conta(false);
  const resposta = await enviar(
    trocar,
    "trocar-senha",
    { senhaAtual: SENHA, senha: NOVA },
    cabecalhos,
  );

  expect(resposta.status).toBe(200);
  expect(await caixa(email)).toEqual([]);
});

it.skipIf(process.env.MEDIR_SENHA !== "1")(
  "diferença média de tempo com e sem conta, 100 pares",
  { timeout: 85_000 },
  async () => {
    const { email } = await conta();
    const medir = async (pedirResposta: () => Promise<Response>, esperado: number) => {
      const inicio = performance.now();
      const resposta = await pedirResposta();
      await resposta.text();
      expect(resposta.status).toBe(esperado);
      return performance.now() - inicio;
    };
    for (const tipo of ["recuperação", "entrada"] as const) {
      const comConta: number[] = [];
      const semConta: number[] = [];
      for (let i = -5; i < 100; i++) {
        const a = () => (tipo === "recuperação" ? pedir(email) : logar(email, NOVA));
        const b = () => {
          const ausente = emailNovo();
          return tipo === "recuperação" ? pedir(ausente) : logar(ausente, NOVA);
        };
        const status = tipo === "recuperação" ? 200 : 401;
        const [primeira, segunda] = i % 2 === 0 ? [a, b] : [b, a];
        const t1 = await medir(primeira, status);
        const t2 = await medir(segunda, status);
        if (i < 0) continue;
        comConta.push(i % 2 === 0 ? t1 : t2);
        semConta.push(i % 2 === 0 ? t2 : t1);
      }
      const media = (amostras: number[]) =>
        amostras.reduce((total, ms) => total + ms, 0) / amostras.length;
      const com = media(comConta);
      const sem = media(semConta);
      const diferenca = Math.abs(com - sem);
      process.stdout.write(
        "MEDIDA " +
          tipo +
          " (ms) com=" +
          com.toFixed(3) +
          " sem=" +
          sem.toFixed(3) +
          " diferença=" +
          diferenca.toFixed(3) +
          "\n",
      );
      expect(diferenca).toBeLessThan(50);
    }
  },
);

it("uma falha do envio depois da troca tem diagnóstico sem credenciais", async () => {
  const { email, cabecalhos } = await conta();
  const caixa = montagem().caixaDeEmail;
  if (!caixa) throw new Error("Caixa sintética indisponível.");
  const envio = Promise.withResolvers<void>();
  const observada = envio.promise.catch(() => {});
  const enviarEmail = vi.spyOn(caixa, "enviar").mockImplementation(() => envio.promise);
  const diagnostico = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const resposta = await enviar(
      trocar,
      "trocar-senha",
      { senhaAtual: SENHA, senha: NOVA },
      cabecalhos,
    );
    expect(resposta.status).toBe(200);
    await vi.waitFor(() => expect(enviarEmail).toHaveBeenCalledOnce());

    envio.reject(new Error(`falha do provedor sintético ${email}`));
    await vi.waitFor(() => {
      const registros = diagnostico.mock.calls.flat();
      expect(registros).toContainEqual(expect.stringMatching(/"codigo":"envio_indisponivel"/));
      expect(registros.join(" ")).not.toContain(email);
      expect(registros.join(" ")).not.toContain(NOVA);
    });
  } finally {
    envio.resolve();
    await observada;
    enviarEmail.mockRestore();
    diagnostico.mockRestore();
  }
});

it("o e-mail falho da recuperação tem diagnóstico sem o link", async () => {
  const { email } = await conta();
  await montagem().assentarEntregas();
  const caixa = montagem().caixaDeEmail;
  if (!caixa) throw new Error("Caixa sintética indisponível.");
  const envio = Promise.withResolvers<void>();
  const observada = envio.promise.catch(() => {});
  const enviarEmail = vi.spyOn(caixa, "enviar").mockImplementation(() => envio.promise);
  const diagnostico = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const [presente, ausente] = await Promise.all([pedir(email), pedir(emailNovo())]);
    expect(await presente.text()).toBe(await ausente.text());
    expect(presente.status).toBe(200);
    await vi.waitFor(() => expect(enviarEmail).toHaveBeenCalledOnce());
    const mensagem = enviarEmail.mock.calls[0]?.[0];
    if (mensagem?.tipo !== "recuperacao")
      throw new Error("Recuperação sintética não chegou ao envio.");
    envio.reject(new Error(mensagem.link));
    await vi.waitFor(() => {
      const registros = diagnostico.mock.calls.flat();
      expect(registros).toContainEqual(expect.stringMatching(/"codigo":"envio_indisponivel"/));
      expect(registros.join(" ")).not.toContain(mensagem.link);
      expect(registros.join(" ")).not.toContain(email);
    });
  } finally {
    envio.resolve();
    await observada;
    enviarEmail.mockRestore();
    diagnostico.mockRestore();
  }
});

async function prepararEntradaOAuth() {
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "app-mac",
    redirect_uri: "http://127.0.0.1/retorno",
    scope: "openid",
    state: "entrada-sintetica",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  const inicio = await oauthGet(new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`));
  const endereco = new URL(inicio.headers.get("location") ?? "", ORIGEM);
  expect(endereco.pathname).toBe("/oauth/entrada");
  return (email: string, senha: string) =>
    oauthPost(
      new Request(endereco, {
        method: "POST",
        headers: { origin: ORIGEM },
        body: new URLSearchParams({ email, senha }),
      }),
    );
}

it.each([
  ["web", "troca"],
  ["web", "recuperação"],
  ["OAuth", "troca"],
  ["OAuth", "recuperação"],
] as const)(
  "entradas concorrentes via %s com a senha anterior não sobrevivem à %s",
  { timeout: 45_000 },
  async (canal, via) => {
    const rodadas = process.env.MEDIR_CORRIDA === "1" ? 10 : 2;
    for (let rodada = 0; rodada < rodadas; rodada++) {
      const { email, cabecalhos } = await conta();
      const token = via === "recuperação" ? await obterLink(email) : null;
      const fazerEntrada = canal === "web" ? logar : await prepararEntradaOAuth();
      const sucesso = canal === "web" ? 200 : 303;
      let terminou = false;
      const mudar = (
        token
          ? definir(token)
          : enviar(trocar, "trocar-senha", { senhaAtual: SENHA, senha: NOVA }, cabecalhos)
      ).finally(() => {
        terminou = true;
      });
      const cicloDeEntrada = async () => {
        const respostas: Response[] = [];
        do {
          respostas.push(await fazerEntrada(email, SENHA));
        } while (!terminou);
        return respostas;
      };
      const [mudanca, primeira, segunda] = await Promise.all([
        mudar,
        cicloDeEntrada(),
        cicloDeEntrada(),
      ]);
      expect(mudanca.status).toBe(200);
      for (const entrada of [...primeira, ...segunda]) {
        if (entrada.status === 401) continue;
        expect(entrada.status).toBe(sucesso);
        const cookie = lerCookies(entrada);
        expect(Boolean(cookie)).toBe(true);
        expect((await consultarConta({ ...cabecalhos, cookie })).status).toBe(401);
      }
      const entradaNova = await fazerEntrada(email, NOVA);
      expect(entradaNova.status).toBe(sucesso);
      const cookie = lerCookies(entradaNova);
      expect((await consultarConta({ ...cabecalhos, cookie })).status).toBe(200);
    }
  },
);

it.each(["troca", "recuperação"] as const)(
  "pedido novo mantém os links anteriores, mas a %s invalida todos os links daquela conta",
  async (via) => {
    const { email, cabecalhos } = await conta();
    const primeira = await obterLink(email);
    const segunda = await obterLink(email);
    const pessoaB = await conta();
    const linkDeB = await obterLink(pessoaB.email);
    const consultar = (token: string) =>
      enviar(conferir, "conferir-recuperacao", { token }).then((resposta) => resposta.status);

    expect(await Promise.all([primeira, segunda, linkDeB].map(consultar))).toEqual([200, 200, 200]);
    const mudanca =
      via === "troca"
        ? await enviar(trocar, "trocar-senha", { senhaAtual: SENHA, senha: NOVA }, cabecalhos)
        : await definir(segunda);
    expect(mudanca.status).toBe(200);
    expect(await Promise.all([primeira, segunda, linkDeB].map(consultar))).toEqual([410, 410, 200]);
  },
);

it("rejeita um corpo acima de 8 KB mesmo quando o campo extra seria ignorado", async () => {
  const { email } = await conta();

  const resposta = await enviar(recuperar, "recuperar-senha", { email, sobra: "x".repeat(8192) });

  expect(resposta.status).toBe(400);
  expect(await caixa(email)).toEqual([]);
});

it("link de senha para endereço anterior não vale após confirmar o novo", async () => {
  const pessoa = await conta();
  const novo = emailNovo();
  expect(
    (
      await enviar(
        trocarEmail,
        "trocar-email",
        { email: novo, senhaAtual: SENHA },
        pessoa.cabecalhos,
      )
    ).status,
  ).toBe(200);
  const caixaNova: { link: string } = { link: "" };
  await expect
    .poll(async () => {
      const achada = montagem()
        .caixaDeEmail?.retirar(novo)
        .find((m) => m.tipo === "troca");
      if (achada?.tipo === "troca") caixaNova.link = achada.link;
      return Boolean(caixaNova.link);
    })
    .toBe(true);
  const antigo = await obterLink(pessoa.email);
  const tokenNovo = new URL(caixaNova.link).hash.slice(1);
  expect(
    (await enviar(confirmarEmail, "confirmar-email", { token: tokenNovo }, pessoa.cabecalhos))
      .status,
  ).toBe(200);
  expect((await definir(antigo)).status).toBe(410);
  expect((await logar(novo, SENHA)).status).toBe(200);
  expect((await logar(novo, NOVA)).status).toBe(401);
});

it("pausa senha, autorização e troca de e-mail sem alterar a credencial", async () => {
  const pessoa = await conta();
  const antes = await ambiente.comoAdmin<{ password: string }>(
    `SELECT c.password FROM identity.account c JOIN identity."user" u ON u.id = c."userId" WHERE u.email = $1`,
    [pessoa.email],
  );
  await ambiente.comoAdmin(
    "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
  );
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'rotas_identidade', NULL, clock_timestamp() - interval '54 minutes')`);
  try {
    expect((await definir("link-sintetico")).status).toBe(503);
    expect(
      (await enviar(trocar, "trocar-senha", { senhaAtual: SENHA, senha: NOVA }, pessoa.cabecalhos))
        .status,
    ).toBe(503);
    expect(
      (
        await enviar(
          trocarEmail,
          "trocar-email",
          { email: emailNovo(), senhaAtual: SENHA },
          pessoa.cabecalhos,
        )
      ).status,
    ).toBe(503);
    expect(
      (
        await oauthPost(
          new Request(`${ORIGEM}/oauth/aceite`, { method: "POST", headers: { origin: ORIGEM } }),
        )
      ).status,
    ).toBe(503);
    const depois = await ambiente.comoAdmin<{ password: string }>(
      `SELECT c.password FROM identity.account c JOIN identity."user" u ON u.id = c."userId" WHERE u.email = $1`,
      [pessoa.email],
    );
    expect(depois).toEqual(antes);
  } finally {
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'rotas_identidade'",
    );
    await ambiente.comoAdmin(
      "UPDATE recovery.copy_control SET configured = false, protection_enabled = false",
    );
  }
});
