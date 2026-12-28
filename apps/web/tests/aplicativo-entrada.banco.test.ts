/** Entrar e criar conta de dentro do aplicativo (ADR 0141): o código, o par e as recusas. */
import { createHash, randomBytes } from "node:crypto";
import { criarIdentidade, LimiteDaBiblioteca } from "@app/servidor/identidade";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as criar } from "../app/api/aplicativo/criar-conta/route.ts";
import { GET as entrada } from "../app/api/aplicativo/entrada/route.ts";
import { POST as entrar } from "../app/api/aplicativo/entrar/route.ts";
import { POST as recuperar } from "../app/api/aplicativo/recuperar-senha/route.ts";
import { POST as criarNoSite } from "../app/api/conta/route.ts";
import { POST as entrarNoSite } from "../app/api/entrar/route.ts";
import { POST as autorizacao } from "../app/oauth/[...caminho]/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { OPCOES_DOS_CLIENTES } from "../servidor/aplicativos.ts";
import { resumoDoCadastro } from "../servidor/cadastro-so-para.ts";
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
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const DO_APP = {
  "content-type": "application/json",
  "x-app-version": "0.1.0",
  "x-app-contract": "1",
};
const SENHA = "trilha-sintetica-original";

function pedir(
  rota: (r: Request) => Promise<Response>,
  corpo: object,
  cabecalhos: Record<string, string> = {},
) {
  return rota(
    new Request(`${ORIGEM}/api/aplicativo`, {
      method: "POST",
      headers: { ...DO_APP, ...cabecalhos },
      body: JSON.stringify(corpo),
    }),
  );
}

function pkce() {
  const verificador = randomBytes(32).toString("base64url");
  return { verificador, desafio: createHash("sha256").update(verificador).digest("base64url") };
}

const trocar = (codigo: string, verificador: string, retorno = "http://127.0.0.1:49152/retorno") =>
  autorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: "app-mac",
        code: codigo,
        code_verifier: verificador,
        redirect_uri: retorno,
        installation_id: randomBytes(32).toString("base64url"),
        device_name: "Mac sintético",
        app_version: "0.1.0",
      }),
    }),
  );

const nova = (desafio: string, email = `${crypto.randomUUID()}@exemplo.invalid`) => ({
  nome: "Pessoa sintética",
  email,
  senha: SENHA,
  fuso: "UTC",
  aceite: textosAtuais(),
  code_challenge: desafio,
});

it("cria a conta no aplicativo, troca o código pelo par e repetir não cria duas", async () => {
  const primeira = pkce();
  const dados = nova(primeira.desafio);
  const criada = await pedir(criar, dados);
  expect(criada.status).toBe(200);
  expect(criada.headers.getSetCookie()).toEqual([]);
  const { codigo, conta } = (await criada.json()).data;
  const par = await trocar(codigo, primeira.verificador);
  expect(par.status).toBe(200);
  expect(await par.json()).toMatchObject({ account: conta, token_type: "Bearer" });

  // A resposta perdida: os mesmos dados entram na mesma conta.
  const segunda = pkce();
  const repetida = await pedir(criar, { ...dados, code_challenge: segunda.desafio });
  expect((await repetida.json()).data.conta).toBe(conta);
  const total = await ambiente.comoAdmin('SELECT 1 FROM identity."user" WHERE email = $1', [
    dados.email,
  ]);
  expect(total).toHaveLength(1);

  const outro = pkce();
  const entrou = await pedir(entrar, {
    email: dados.email,
    senha: SENHA,
    fuso: "UTC",
    code_challenge: outro.desafio,
  });
  const lido = (await entrou.json()).data;
  expect(lido.conta).toBe(conta);
  // Sem o verificador, o código não serve.
  expect((await trocar(lido.codigo, primeira.verificador)).status).not.toBe(200);
});

it("senha errada e conta que não existe têm a mesma resposta", async () => {
  const dados = nova(pkce().desafio);
  expect((await pedir(criar, dados)).status).toBe(200);
  const base = { senha: "senha-sintetica-errada", fuso: "UTC", code_challenge: pkce().desafio };
  const errada = await pedir(entrar, { ...base, email: dados.email });
  const ausente = await pedir(entrar, { ...base, email: "ninguem@exemplo.invalid" });
  expect([errada.status, ausente.status]).toEqual([401, 401]);
  const corpo = await errada.json();
  expect(corpo.error.code).toBe("credenciais");
  expect(await ausente.json()).toEqual(corpo);
});

it.each([
  ["origin", ORIGEM],
  ["cookie", "a=b"],
  ["authorization", "Bearer sintetico"],
  ["sec-fetch-site", "same-origin"],
])("página da web e outro cliente não usam as rotas do aplicativo: %s", async (nome, valor) => {
  const resposta = await pedir(entrar, {}, { [nome]: valor });
  expect(resposta.status).toBe(403);
  expect((await resposta.json()).error.code).toBe("sem_permissao");
});

it("cobra a versão do app, o aceite e um e-mail ainda livre", async () => {
  const velho = await pedir(criar, nova(pkce().desafio), { "x-app-version": "0.0.1" });
  expect((await velho.json()).error.code).toBe("versao_antiga");
  const semAceite = await pedir(criar, { ...nova(pkce().desafio), aceite: {} });
  expect(await semAceite.json()).toMatchObject({ error: { code: "aceite" } });
  const dados = nova(pkce().desafio);
  await pedir(criar, dados);
  const usado = await pedir(criar, { ...dados, senha: "outra-senha-sintetica-longa" });
  expect((await usado.json()).error.code).toBe("email_em_uso");
});

it("diz os textos vigentes e pede a senha nova com a mesma resposta para qualquer e-mail", async () => {
  const lida = await entrada(new Request(`${ORIGEM}/api/aplicativo/entrada`, { headers: DO_APP }));
  expect((await lida.json()).data.cadastro).toBe("aberto");
  const pedido = await pedir(recuperar, { email: "ninguem@exemplo.invalid" });
  expect(await pedido.json()).toEqual({ data: {} });
});

it("a sessão da entrada vence com o código e some na troca, sem trancar o Cofre nem o aparelho", async () => {
  const { verificador, desafio } = pkce();
  const criada = await pedir(criar, nova(desafio));
  const { codigo, conta } = (await criada.json()).data;
  const sessoes = () =>
    ambiente.comoAdmin<{ entrada: boolean; curta: boolean }>(
      `SELECT entrada_do_aplicativo AS entrada,
         "expiresAt" <= clock_timestamp() + interval '10 minutes' AS curta
       FROM identity."session" WHERE "userId" = $1`,
      [conta],
    );
  expect(await sessoes()).toEqual([{ entrada: true, curta: true }]);
  await ambiente.comoAdmin(
    "INSERT INTO private_access_epochs (owner_id, scope, resource_id) VALUES ($1, 'cofre', $1)",
    [conta],
  );
  const epoca = () =>
    ambiente.comoAdmin("SELECT epoch FROM private_access_epochs WHERE owner_id = $1", [conta]);
  const antes = await epoca();

  const par = await trocar(codigo, verificador);
  expect(par.status).toBe(200);
  expect(await sessoes()).toEqual([]);
  expect(await epoca()).toEqual(antes);
  // O aparelho tem vida própria: renova sem a sessão.
  const renovado = await autorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: "app-mac",
        refresh_token: (await par.json()).refresh_token,
      }),
    }),
  );
  expect(renovado.status).toBe(200);
});

it("o código vale uma vez e só com o retorno do app", async () => {
  const primeira = pkce();
  const { codigo } = (await (await pedir(criar, nova(primeira.desafio))).json()).data;
  expect((await trocar(codigo, primeira.verificador)).status).toBe(200);
  expect((await trocar(codigo, primeira.verificador)).status).not.toBe(200);
  const segunda = pkce();
  const outro = (await (await pedir(criar, nova(segunda.desafio))).json()).data.codigo;
  expect(
    (await trocar(outro, segunda.verificador, "http://127.0.0.1:49152/outro")).status,
  ).not.toBe(200);
});

it("recusa senha vazada, fuso inválido, cadastro pausado e conta suspensa", async () => {
  const fraca = await pedir(criar, { ...nova(pkce().desafio), senha: "abacaxi123" });
  expect((await fraca.json()).error.code).toBe("senha_fraca");
  const semFuso = await pedir(criar, { ...nova(pkce().desafio), fuso: "Lugar/Nenhum" });
  expect(await semFuso.json()).toMatchObject({ error: { code: "invalido", campo: "fuso" } });

  vi.stubEnv("CADASTRO_PAUSADO", "sim");
  try {
    const pausado = await pedir(criar, nova(pkce().desafio));
    expect((await pausado.json()).error.code).toBe("cadastro_fechado");
  } finally {
    vi.stubEnv("CADASTRO_PAUSADO", "");
  }

  const dados = nova(pkce().desafio);
  const { conta } = (await (await pedir(criar, dados)).json()).data;
  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at = now(), deletion_due_at = now() + interval '7 days' WHERE owner_id = $1",
    [conta],
  );
  const suspensa = await pedir(entrar, {
    email: dados.email,
    senha: SENHA,
    fuso: "UTC",
    code_challenge: pkce().desafio,
  });
  expect((await suspensa.json()).error.code).toBe("conta_suspensa");
});

it("o limite de senha soma o app e o site na mesma conta, e o desafio libera o app", async () => {
  const dados = nova(pkce().desafio);
  expect((await pedir(criar, dados)).status).toBe(200);
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("LIMITE_SENHA_TENTATIVAS", "2");
  vi.stubEnv("LIMITE_SENHA_AGREGADO", "2");
  const rede = { "x-rede-confiavel": "203.0.113.90" };
  const errada = { email: dados.email, senha: "senha-sintetica-errada" };
  const noApp = () =>
    pedir(entrar, { ...errada, fuso: "UTC", code_challenge: pkce().desafio }, rede);
  try {
    const site = await entrarNoSite(
      new Request(`${ORIGEM}/api/entrar`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json", ...rede },
        body: JSON.stringify(errada),
      }),
    );
    expect(site.status).toBe(401);
    expect((await noApp()).status).toBe(401);
    const barrada = await noApp();
    expect(barrada.status).toBe(429);
    const { error } = await barrada.json();
    expect(["limite", "desafio_necessario"]).toContain(error.code);
    if (error.code === "desafio_necessario") {
      const resolvida = await pedir(
        entrar,
        {
          ...errada,
          senha: SENHA,
          fuso: "UTC",
          code_challenge: pkce().desafio,
          desafio: { token: error.desafio.token, resposta: "8" },
        },
        rede,
      );
      expect(resolvida.status).toBe(200);
    }
  } finally {
    vi.stubEnv("ABUSO_LIMITES_ATIVOS", "");
    vi.stubEnv("CABECALHO_DE_REDE", "");
  }
});

/** Com o limite da biblioteca ligado como em produção. */
const comLimite = () =>
  criarIdentidade({
    conexoes: montagem().banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    cabecalhoDeRede: "x-rede-confiavel",
    limiteDaBibliotecaLigado: true,
    ...OPCOES_DOS_CLIENTES,
  });
const daRede = (endereco: string) => new Headers({ "x-rede-confiavel": endereco });

it("no app, o limite da biblioteca é por endereço, e não de todo mundo junto", async () => {
  const identidade = comLimite();
  const dados = nova(pkce().desafio);
  await pedir(criar, dados);
  const sessao = await identidade.abrirSessao({ email: dados.email, senha: SENHA });
  const codigo = (endereco: string) =>
    identidade.codigoDoAplicativo({
      cookies: sessao?.cookies ?? [],
      cliente: "app-mac",
      retorno: "http://127.0.0.1:49152/retorno",
      desafioDoCodigo: pkce().desafio,
      rede: daRede(endereco),
    });
  for (let i = 0; i < 30; i++) await codigo("203.0.113.101");
  await expect(codigo("203.0.113.101")).rejects.toThrow(LimiteDaBiblioteca);
  await expect(codigo("203.0.113.102")).resolves.toBeTruthy();
});

it("no navegador, o limite da biblioteca é por endereço e não vira senha errada", async () => {
  const identidade = comLimite();
  const pedidoDeEntrada = new URL(`${ORIGEM}/oauth/oauth2/authorize`);
  pedidoDeEntrada.search = new URLSearchParams({
    response_type: "code",
    client_id: "app-mac",
    redirect_uri: "http://127.0.0.1:49152/retorno",
    scope: "openid offline_access",
    state: "estado-sintetico",
    code_challenge: pkce().desafio,
    code_challenge_method: "S256",
  }).toString();
  const autorizada = await identidade.tratarAutorizacao(
    new Request(pedidoDeEntrada, { headers: daRede("203.0.113.110") }),
    montagem().relogio.agora(),
  );
  const destino = new URL(autorizada.headers.get("location") ?? "", ORIGEM);
  const tentar = (endereco: string) =>
    identidade.tratarEntrada(
      new Request(destino, {
        method: "POST",
        headers: { origin: ORIGEM, "x-rede-confiavel": endereco },
        body: new URLSearchParams({ email: "ninguem@exemplo.invalid", senha: "errada-sintetica" }),
      }),
    );
  for (let i = 0; i < 3; i++) expect((await tentar("203.0.113.111")).status).toBe(401);
  expect((await tentar("203.0.113.111")).status).toBe(429);
  expect((await tentar("203.0.113.112")).status).toBe(401);
});

it("com CADASTRO_SO_PARA, só aquele e-mail cria conta, nas duas entradas", async () => {
  const dono = `${crypto.randomUUID()}@exemplo.invalid`;
  vi.stubEnv("CADASTRO_SO_PARA", resumoDoCadastro(dono, ambiente.fontes.chave));
  try {
    const fora = nova(pkce().desafio);
    const noApp = await pedir(criar, fora);
    vi.stubEnv("CADASTRO_PAUSADO", "sim");
    const fechado = await pedir(criar, nova(pkce().desafio));
    vi.stubEnv("CADASTRO_PAUSADO", "");
    // A mesma resposta do cadastro fechado: nada diz que há uma lista.
    expect(noApp.status).toBe(fechado.status);
    expect(await noApp.json()).toEqual(await fechado.json());

    const noSite = await criarNoSite(
      new Request(`${ORIGEM}/api/conta`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGEM },
        body: JSON.stringify(nova(pkce().desafio)),
      }),
    );
    expect(noSite.status).toBe(404);
    expect(
      await ambiente.comoAdmin('SELECT 1 FROM identity."user" WHERE email = $1', [fora.email]),
    ).toHaveLength(0);

    // Com senha fraca, o e-mail da lista responde como qualquer outro.
    const fraca = async (email?: string) => {
      const resposta = await pedir(criar, { ...nova(pkce().desafio, email), senha: "12345678" });
      return [resposta.status, await resposta.json()];
    };
    expect(await fraca(dono)).toEqual(await fraca());

    expect((await pedir(criar, nova(pkce().desafio, dono))).status).toBe(200);
  } finally {
    vi.stubEnv("CADASTRO_PAUSADO", "");
    vi.stubEnv("CADASTRO_SO_PARA", "");
  }
});
