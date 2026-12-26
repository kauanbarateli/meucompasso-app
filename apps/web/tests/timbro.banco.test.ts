import { createHash } from "node:crypto";
import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let api: ReturnType<typeof criarApiDoTimbro>;
let a: Pessoa;
let b: Pessoa;
let tokenA: string;
let tokenAOutro: string;
let tokenB: string;
let tokenSemCapacidade: string;

async function clienteDa(pessoa: Pessoa, nome: string, capacidade = true) {
  const token = `token_sintetico_${nome}`;
  const digest = createHash("sha256").update(token).digest("base64url");
  const codigo = `codigo-sintetico-${nome}`;
  const rodar = (consulta: string, parametros: unknown[]) =>
    ambiente.comoAdmin(consulta, parametros);
  await rodar(
    `INSERT INTO identity."oauthClient" ("clientId", "redirectUris") VALUES ($1, '["https://cliente.exemplo.invalid/retorno"]')`,
    [nome],
  );
  await rodar(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'timbro')",
    [pessoa.titular, nome],
  );
  if (capacidade) {
    await rodar(
      "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'transcricoes.publicar')",
      [pessoa.titular, nome],
    );
    await rodar(
      "INSERT INTO identity.approved_client_capability (owner_id, client_id, capability) SELECT owner_id, client_id, capability FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, nome],
    );
  }
  await rodar(
    "INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version) SELECT $3, owner_id, client_id, generation, version FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, nome, codigo],
  );
  await rodar(
    `INSERT INTO identity."oauthAccessToken"
      (token, "clientId", "sessionId", "userId", "expiresAt", "createdAt", scopes, "authorizationCodeId")
     SELECT $3, $2, id, $1, '2030-01-01', $4, '[]', $5
     FROM identity."session" WHERE "userId" = $1 LIMIT 1`,
    [pessoa.titular, nome, digest, ambiente.relogio.agora(), codigo],
  );
  return token;
}

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  api = criarApiDoTimbro(ambiente.fontes);
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  tokenA = await clienteDa(a, "timbro-a");
  tokenAOutro = await clienteDa(a, "timbro-a-outro");
  tokenB = await clienteDa(b, "timbro-b");
  tokenSemCapacidade = await clienteDa(a, "timbro-sem-capacidade", false);
});
afterAll(() => ambiente?.fechar());

const caminho = (publicacao: string) => `/api/v1/timbro/publications/${publicacao}`;
const manual = (sessionId = exemplo.sessionId) => ({
  mode: "manual",
  sessionId,
  noticeVersion: "1",
});

function enviar(metodo: string, caminho: string, token: string | null, dados?: unknown) {
  return api.tratar(
    new Request(`${ORIGEM}${caminho}`, {
      method: metodo,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(dados === undefined ? {} : { body: JSON.stringify(dados) }),
    }),
  );
}

it("registra autorização manual e repete a confirmação sem alterar sessão ou aviso", async () => {
  const id = ambiente.novoId();
  const dados = manual(ambiente.novoId());
  const esperado = { status: "authorized", publicationId: id, sessionId: dados.sessionId };
  for (const _tentativa of [1, 2]) {
    const resposta = await enviar("PUT", caminho(id), tokenA, dados);
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual(esperado);
  }
  const estado = await enviar("GET", caminho(id), tokenA);
  expect(await estado.json()).toEqual(esperado);
  expect((await enviar("PUT", caminho(id), tokenA, { ...dados, noticeVersion: "2" })).status).toBe(
    409,
  );
});

it("isola a publicação por conta e cliente, inclusive na tentativa de autorizar", async () => {
  const id = ambiente.novoId();
  const dados = manual(ambiente.novoId());
  expect((await enviar("PUT", caminho(id), tokenA, dados)).status).toBe(200);
  for (const outro of [tokenB, tokenAOutro]) {
    expect((await enviar("GET", caminho(id), outro)).status).toBe(404);
    expect((await enviar("DELETE", caminho(id), outro)).status).toBe(404);
  }
  expect((await enviar("PUT", caminho(id), tokenAOutro, dados)).status).toBe(404);
  expect((await enviar("GET", caminho(id), tokenA)).status).toBe(200);
});

it("recusa ausência de sessão ou capacidade e veda tarefas e Drive ao Timbro", async () => {
  const id = ambiente.novoId();
  expect((await enviar("PUT", caminho(id), null, manual())).status).toBe(401);
  expect((await enviar("PUT", caminho(id), tokenSemCapacidade, manual())).status).toBe(403);
  for (const consulta of ["listaDeTarefas", "drive"]) {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/${consulta}`, {
        headers: { authorization: `Bearer ${tokenA}` },
      }),
    );
    expect(resposta.status).toBe(403);
  }
});
