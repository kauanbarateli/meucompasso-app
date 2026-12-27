/** Entrar e criar conta de dentro do aplicativo (ADR 0141): o código, o par e as recusas. */
import { createHash, randomBytes } from "node:crypto";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as criar } from "../app/api/aplicativo/criar-conta/route.ts";
import { GET as entrada } from "../app/api/aplicativo/entrada/route.ts";
import { POST as entrar } from "../app/api/aplicativo/entrar/route.ts";
import { POST as recuperar } from "../app/api/aplicativo/recuperar-senha/route.ts";
import { POST as autorizacao } from "../app/oauth/[...caminho]/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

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

const trocar = (codigo: string, verificador: string) =>
  autorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: "app-mac",
        code: codigo,
        code_verifier: verificador,
        redirect_uri: "http://127.0.0.1:49152/retorno",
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
