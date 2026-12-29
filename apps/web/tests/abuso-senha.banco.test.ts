import { concluirTentativaDeSenha, reservarTentativaDeSenha } from "@app/servidor/limites-de-abuso";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { POST as trocar } from "../app/api/trocar-senha/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
const SENHA = "senha sintética para entrada";
const ERRADA = "uma senha sintética errada";
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const pedido = (
  caminho: string,
  corpo: object,
  rede: string,
  cabecalhos: Record<string, string> = {},
) =>
  new Request(`${ORIGEM}/api/${caminho}`, {
    method: "POST",
    headers: {
      origin: ORIGEM,
      "content-type": "application/json",
      "x-rede-confiavel": rede,
      ...cabecalhos,
    },
    body: JSON.stringify(corpo),
  });

async function conta(rede: string) {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const resposta = await cadastrar(
    pedido(
      "conta",
      {
        nome: "Pessoa sintética",
        email,
        senha: SENHA,
        fuso: "UTC",
        aceite: textosAtuais(),
      },
      rede,
    ),
  );
  expect(resposta.status).toBe(200);
  const { data } = await resposta.json();
  const cookie =
    resposta.headers
      .getSetCookie()
      .find((item) => /better-auth[.]session_token=/.test(item))
      ?.split(";")[0] ?? "";
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  return { email, titular: data.conta as string, cookie };
}

it("conta erros de entrada por conta e rede sem bloquear outra rede", async () => {
  const rede = "203.0.113.21";
  const pessoa = await conta(rede);
  for (let i = 0; i < 10; i++) {
    expect(
      (await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede))).status,
    ).toBe(401);
  }
  const bloqueada = await entrar(pedido("entrar", { email: pessoa.email, senha: SENHA }, rede));
  expect(bloqueada.status).toBe(429);
  const outraRede = await entrar(
    pedido("entrar", { email: pessoa.email, senha: SENHA }, "203.0.113.22"),
  );
  expect(outraRede.status).toBe(200);
});

it("a sessão válida tem contagem própria para conferir e trocar a senha", async () => {
  const rede = "203.0.113.31";
  const pessoa = await conta(rede);
  for (let i = 0; i < 10; i++) {
    expect(
      (await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede))).status,
    ).toBe(401);
  }
  const confirmar = new Request(`${ORIGEM}/confirmacao-sintetica`, {
    method: "POST",
    headers: { cookie: pessoa.cookie, "x-rede-confiavel": rede },
  });
  await expect(montagem().identidade.confirmarSenha(confirmar, SENHA)).resolves.toBe(true);
  const cabecalhos = { cookie: pessoa.cookie, "x-app-account": pessoa.titular };
  for (let i = 0; i < 10; i++) {
    expect(
      (
        await trocar(
          pedido(
            "trocar-senha",
            { senhaAtual: ERRADA, senha: "nova senha sintética longa" },
            rede,
            cabecalhos,
          ),
        )
      ).status,
    ).toBe(403);
  }
  await expect(montagem().identidade.confirmarSenha(confirmar, SENHA)).rejects.toMatchObject({
    codigo: "limite",
  });
});

it("a resposta de limite não revela se o endereço tem conta", async () => {
  const rede = "203.0.113.41";
  const pessoa = await conta(rede);
  const ausente = `${crypto.randomUUID()}@exemplo.invalid`;
  for (let i = 0; i < 10; i++) {
    await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede));
    await entrar(pedido("entrar", { email: ausente, senha: ERRADA }, rede));
  }
  const real = await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede));
  const falso = await entrar(pedido("entrar", { email: ausente, senha: ERRADA }, rede));
  expect([real.status, await real.text()]).toEqual([falso.status, await falso.text()]);
});

it("erros distribuídos exigem desafio, sem bloquear a conta", async () => {
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  const pessoa = await conta("203.0.113.51");
  for (let indice = 0; indice < 11; indice++) {
    const rede = `198.51.100.${indice + 1}`;
    await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede));
  }
  const resposta = await entrar(
    pedido("entrar", { email: pessoa.email, senha: SENHA }, "203.0.113.52"),
  );
  expect(resposta.status).toBe(429);
  const corpo = (await resposta.json()) as { error: { code: string; desafio: { token: string } } };
  expect(corpo.error.code).toBe("desafio_necessario");
  const desafio = { token: corpo.error.desafio.token, resposta: "8" };
  const dados = { email: pessoa.email, senha: SENHA, desafio };
  expect((await entrar(pedido("entrar", dados, "203.0.113.52"))).status).toBe(200);
  expect((await entrar(pedido("entrar", dados, "203.0.113.52"))).status).toBe(429);
});

it("reservas simultâneas contam sem prorrogar a janela recusada", async () => {
  const sujeito = { email: `${crypto.randomUUID()}@exemplo.invalid` };
  const rede = "A".repeat(43);
  const opcoes = { limite: 10, agregado: 10, resolveu: false };
  const reservas = await Promise.all(
    Array.from({ length: 11 }, () =>
      reservarTentativaDeSenha(
        ambiente.banco.conexoes,
        ambiente.fontes.chave,
        sujeito,
        rede,
        opcoes,
      ),
    ),
  );
  const aceitas = reservas.filter((reserva) => reserva.situacao === "permitido");
  expect(aceitas).toHaveLength(10);
  expect(reservas.filter((reserva) => reserva.situacao === "espera")).toHaveLength(1);
  await Promise.all(
    aceitas.map((reserva) => {
      if (reserva.situacao !== "permitido") throw new Error("Reserva ausente.");
      return concluirTentativaDeSenha(ambiente.banco.conexoes, reserva.id, false);
    }),
  );
  const ids = aceitas.flatMap((reserva) => (reserva.situacao === "permitido" ? [reserva.id] : []));
  const [linha] = await ambiente.comoAdmin<{ grupo: string; bloqueio: Date }>(
    "SELECT a.group_hash AS grupo, d.blocked_until AS bloqueio FROM identity.password_attempt a JOIN identity.password_denial d ON d.subject_hash = a.group_hash WHERE a.id = ANY($1::uuid[]) LIMIT 1",
    [ids],
  );
  if (!linha) throw new Error("Espera sintética não encontrada.");
  await ambiente.comoAdmin(
    "UPDATE identity.password_attempt SET created_at = clock_timestamp() - interval '16 minutes' WHERE id = ANY($1::uuid[])",
    [ids],
  );
  const durante = await reservarTentativaDeSenha(
    ambiente.banco.conexoes,
    ambiente.fontes.chave,
    sujeito,
    rede,
    opcoes,
  );
  expect(durante.situacao).toBe("espera");
  const [depoisDaRecusa] = await ambiente.comoAdmin<{ bloqueio: Date }>(
    "SELECT blocked_until AS bloqueio FROM identity.password_denial WHERE subject_hash = $1",
    [linha.grupo],
  );
  expect(depoisDaRecusa?.bloqueio.getTime()).toBe(linha.bloqueio.getTime());
  await ambiente.comoAdmin(
    "UPDATE identity.password_denial SET blocked_until = clock_timestamp() - interval '1 second' WHERE subject_hash = $1",
    [linha.grupo],
  );
  const depois = await reservarTentativaDeSenha(
    ambiente.banco.conexoes,
    ambiente.fontes.chave,
    sujeito,
    rede,
    opcoes,
  );
  expect(depois.situacao).toBe("permitido");
});

it("a entrada OAuth não contorna a espera da mesma conta e rede", async () => {
  const rede = "203.0.113.131";
  const pessoa = await conta(rede);
  for (let indice = 0; indice < 10; indice++)
    expect(
      (await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede))).status,
    ).toBe(401);
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "app-mac",
    redirect_uri: "http://127.0.0.1/retorno",
    scope: "openid",
    state: "estado-sintetico",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  const inicio = await GET(new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`));
  const endereco = new URL(inicio.headers.get("location") ?? "", ORIGEM);
  expect(endereco.pathname).toBe("/oauth/entrada");
  const resposta = await POST(
    new Request(endereco, {
      method: "POST",
      headers: { origin: ORIGEM, "x-rede-confiavel": rede },
      body: new URLSearchParams({ email: pessoa.email, senha: SENHA }),
    }),
  );
  expect(resposta.status).toBe(429);
});

it("a troca de e-mail compartilha a janela da credencial válida", async () => {
  const rede = "203.0.113.141";
  const pessoa = await conta(rede);
  const { POST: trocarEmail } = await import("../app/api/trocar-email/route.ts");
  const cabecalhos = { cookie: pessoa.cookie, "x-app-account": pessoa.titular };
  for (let indice = 0; indice < 10; indice++) {
    const resposta = await trocarEmail(
      pedido(
        "trocar-email",
        {
          email: `${crypto.randomUUID()}@exemplo.invalid`,
          senhaAtual: ERRADA,
        },
        rede,
        cabecalhos,
      ),
    );
    expect(resposta.status).toBe(403);
  }
  const confirmar = new Request(`${ORIGEM}/confirmacao-sintetica`, {
    method: "POST",
    headers: { cookie: pessoa.cookie },
  });
  await expect(montagem().identidade.confirmarSenha(confirmar, SENHA)).rejects.toMatchObject({
    codigo: "limite",
  });
});

it("repetir o cadastro de uma conta existente não contorna o limite da entrada", async () => {
  const rede = "203.0.113.151";
  const pessoa = await conta(rede);
  for (let indice = 0; indice < 10; indice++)
    expect(
      (await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, rede))).status,
    ).toBe(401);
  const dados = {
    nome: "Pessoa sintética",
    email: pessoa.email,
    senha: SENHA,
    fuso: "UTC",
    aceite: textosAtuais(),
  };
  expect((await cadastrar(pedido("conta", dados, rede))).status).toBe(429);
  expect((await cadastrar(pedido("conta", dados, "203.0.113.152"))).status).toBe(200);
});

it("senha não conta rede com chave do dia anterior", async () => {
  const [relogio] = await ambiente.comoAdmin<{ ontem: string }>(
    "SELECT ((clock_timestamp() AT TIME ZONE 'UTC')::date - 1)::text AS ontem",
  );
  if (!relogio) throw new Error("Relógio do banco indisponível.");
  const resultado = await reservarTentativaDeSenha(
    ambiente.banco.conexoes,
    ambiente.fontes.chave,
    { email: `${crypto.randomUUID()}@exemplo.invalid` },
    "A".repeat(43),
    { limite: 10, agregado: 10, resolveu: false, dia: relogio.ontem },
  );
  expect(resultado.situacao).toBe("dia_mudou");
});

it("trocas repetidas de senha são contadas por conta, mesmo com nova sessão", async () => {
  vi.stubEnv("LIMITE_TROCAS_SENHA", "2");
  const rede = "203.0.113.161";
  const pessoa = await conta(rede);
  let cookie = pessoa.cookie;
  let atual = SENHA;
  try {
    for (let indice = 0; indice < 2; indice++) {
      const nova = `outra senha sintética longa ${indice}`;
      const resposta = await trocar(
        pedido("trocar-senha", { senhaAtual: atual, senha: nova }, rede, {
          cookie,
          "x-app-account": pessoa.titular,
        }),
      );
      expect(resposta.status).toBe(200);
      const sessao = resposta.headers
        .getSetCookie()
        .find((item) => /better-auth[.]session_token=/.test(item));
      if (!sessao) throw new Error("Sessão sintética ausente.");
      cookie = sessao.split(";")[0] ?? "";
      atual = nova;
    }
    const terceira = await trocar(
      pedido(
        "trocar-senha",
        {
          senhaAtual: atual,
          senha: "uma terceira senha sintética longa",
        },
        rede,
        { cookie, "x-app-account": pessoa.titular },
      ),
    );
    expect(terceira.status).toBe(429);
    const { POST: recuperar } = await import("../app/api/recuperar-senha/route.ts");
    expect((await recuperar(pedido("recuperar-senha", { email: pessoa.email }, rede))).status).toBe(
      200,
    );
  } finally {
    vi.stubEnv("LIMITE_TROCAS_SENHA", "3");
  }
});

it("origem desconhecida usa o teto geral e desafio, sem trancar a entrada", async () => {
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.stubEnv("LIMITE_SENHA_GERAL_HORA", "2");
  const pessoa = await conta("203.0.113.171");
  try {
    for (let indice = 0; indice < 2; indice++)
      expect(
        (await entrar(pedido("entrar", { email: pessoa.email, senha: ERRADA }, "inválida"))).status,
      ).toBe(401);
    const bloqueio = await entrar(
      pedido("entrar", { email: pessoa.email, senha: SENHA }, "inválida"),
    );
    expect(bloqueio.status).toBe(429);
    const corpo = (await bloqueio.json()) as {
      error: { code: string; desafio: { token: string } };
    };
    expect(corpo.error.code).toBe("desafio_necessario");
    expect(
      (
        await entrar(
          pedido(
            "entrar",
            {
              email: pessoa.email,
              senha: SENHA,
              desafio: { token: corpo.error.desafio.token, resposta: "8" },
            },
            "inválida",
          ),
        )
      ).status,
    ).toBe(200);
  } finally {
    vi.stubEnv("LIMITE_SENHA_GERAL_HORA", "1000");
  }
});

it("a entrada com desafio oferece as mesmas duas ligações", async () => {
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  const pessoa = await conta("203.0.113.161");
  for (let indice = 0; indice < 11; indice++)
    await entrar(
      pedido("entrar", { email: pessoa.email, senha: ERRADA }, `198.51.101.${indice + 1}`),
    );
  const { GET, POST } = await import("../app/oauth/[...caminho]/route.ts");
  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: "app-mac",
    redirect_uri: "http://127.0.0.1/retorno",
    scope: "openid",
    state: "estado-sintetico",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
  });
  const inicio = await GET(new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`));
  const resposta = await POST(
    new Request(new URL(inicio.headers.get("location") ?? "", ORIGEM), {
      method: "POST",
      headers: { origin: ORIGEM, "x-rede-confiavel": "203.0.113.162" },
      body: new URLSearchParams({ email: pessoa.email, senha: SENHA }),
    }),
  );
  expect(resposta.status).toBe(429);
  const tela = await resposta.text();
  expect(tela).toContain("Resolva o desafio");
  expect(tela).toContain('<a href="/criar-conta?origem=app" rel="noreferrer">Criar conta</a>');
  expect(tela).toContain('<a href="/recuperar-senha" rel="noreferrer">Esqueci a senha</a>');
});
