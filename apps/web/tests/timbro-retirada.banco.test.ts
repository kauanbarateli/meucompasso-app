/** A reunião retirada e o que ainda pode tentar trazê-la de volta (TB03-02). Só dados sintéticos. */

import { createHash } from "node:crypto";
import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";

type Texto = typeof exemplo;
let ambiente: Ambiente;
let api: ReturnType<typeof criarApiDoTimbro>;
let a: Pessoa;
let b: Pessoa;
let macUm: string;
let macDois: string;
let macDeB: string;
let ordem = 0;

async function clienteDa(pessoa: Pessoa) {
  const nome = `sonda-tb0302-${++ordem}`;
  const token = `token_sonda_${nome}`;
  const codigo = `codigo-sonda-${nome}`;
  const dono = [pessoa.titular, nome];
  const rodar = (consulta: string, valores: unknown[]) => ambiente.comoAdmin(consulta, valores);
  await rodar(
    `INSERT INTO identity."oauthClient" ("clientId", "redirectUris") VALUES ($1, '["https://cliente.exemplo.invalid/retorno"]')`,
    [nome],
  );
  await rodar(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'timbro')",
    dono,
  );
  await rodar(
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'transcricoes.publicar'), ($1, $2, 'transcricoes.retirar')",
    dono,
  );
  await rodar(
    "INSERT INTO identity.approved_client_capability (owner_id, client_id, capability) SELECT owner_id, client_id, capability FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2",
    dono,
  );
  await rodar(
    "INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version) SELECT $3, owner_id, client_id, generation, version FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [...dono, codigo],
  );
  await rodar(
    `INSERT INTO identity."oauthAccessToken"
      (token, "clientId", "sessionId", "userId", "expiresAt", "createdAt", scopes, "authorizationCodeId")
     SELECT $3, $2, id, $1, '2030-01-01', $4, '[]', $5
     FROM identity."session" WHERE "userId" = $1 LIMIT 1`,
    [
      ...dono,
      createHash("sha256").update(token).digest("base64url"),
      ambiente.relogio.agora(),
      codigo,
    ],
  );
  return token;
}

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  api = criarApiDoTimbro(ambiente.fontes);
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  macUm = await clienteDa(a);
  macDois = await clienteDa(a);
  macDeB = await clienteDa(b);
});
afterAll(() => ambiente?.fechar());

function enviar(metodo: string, caminho: string, token: string, dados?: unknown, chave?: string) {
  return api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/${caminho}`, {
      method: metodo,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...(chave && { "idempotency-key": chave }),
      },
      ...(dados !== undefined && { body: JSON.stringify(dados) }),
    }),
  );
}
const autorizar = (dados: Texto, extra: Record<string, unknown> = {}, token = macUm) =>
  enviar("PUT", `publications/${dados.publicationId}`, token, {
    mode: "manual",
    sessionId: dados.sessionId,
    noticeVersion: "1",
    ...extra,
  });
const publicar = (dados: Texto, token = macUm) =>
  enviar("PUT", `transcripts/${dados.sessionId}`, token, dados, ambiente.novoId());
const retirar = (dados: Texto, token = macUm) =>
  enviar("DELETE", `publications/${dados.publicationId}`, token);
const estado = async (dados: Texto, token = macUm) =>
  (await enviar("GET", `publications/${dados.publicationId}`, token)).json();

/** Cada texto leva uma palavra que só ele tem. */
function texto(palavra: string, base: Partial<Texto> = {}): Texto {
  return {
    ...exemplo,
    sessionId: ambiente.novoId(),
    ...base,
    publicationId: ambiente.novoId(),
    utterances: exemplo.utterances.map((fala) => ({ ...fala, text: `Fala com ${palavra}.` })),
  };
}
async function receber(dados: Texto, extra: Record<string, unknown> = {}) {
  expect((await autorizar(dados, extra)).status).toBe(200);
  const resposta = await publicar(dados);
  expect(resposta.status).toBe(200);
  return (await resposta.json()).documentId as string;
}
async function apagarNoDrive(item: string) {
  for (const [comando, observed_version] of [
    ["excluirItemDoDrive", 1],
    ["esvaziarLixeiraDoDrive", 2],
  ] as const) {
    const { corpo } = await a.comando(comando, { entity_id: item, observed_version });
    expect(corpo.receipt, comando).toMatchObject({ result: "applied" });
  }
}
const fila = (...ids: string[]) =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => ids.includes(id)),
  }).executar();

/** Enviada, retirada e enviada de novo pelo gesto da pessoa. */
async function enviadaDeNovo() {
  const primeira = texto("alfazema");
  await receber(primeira);
  expect((await retirar(primeira)).status).toBe(200);
  const segunda = texto("bergamota", { sessionId: primeira.sessionId });
  const documento = await receber(segunda, { afterWithdrawal: true });
  return { primeira, segunda, documento };
}

// TB03-02

it("a retirada antiga repetida e a conta B não alcançam o que foi enviado de novo", async () => {
  const { primeira, segunda, documento } = await enviadaDeNovo();
  expect((await retirar(primeira)).status).toBe(200);
  for (const token of [macDeB, macDois]) {
    expect((await retirar(segunda, token)).status).toBe(404);
  }
  expect(await estado(segunda)).toMatchObject({ documentId: documento, revision: 1 });
});

it("a correção do que foi enviado de novo é aceita enquanto o documento existe", async () => {
  const { segunda, documento } = await enviadaDeNovo();
  const correcao = texto("camomila", { sessionId: segunda.sessionId, revision: 2 });
  expect(await receber(correcao, { revision: 2, afterWithdrawal: true })).toBe(documento);
});

it("a correção parada sem rede é recusada de vez depois de outra retirada", async () => {
  // Responder com a revisão 0 faria o aplicativo ler uma cópia restaurada e voltar a contar.
  const { segunda, documento } = await enviadaDeNovo();
  await apagarNoDrive(documento);
  const correcao = texto("dormideira", { sessionId: segunda.sessionId, revision: 2 });
  const resposta = await autorizar(correcao, { revision: 2, afterWithdrawal: true });
  expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject({
    status: 410,
    corpo: { code: "reuniao_retirada" },
  });
});

it("os trabalhos de Busca e Reuniões após esvaziar a lixeira não guardam conteúdo", async () => {
  // Cada mudança do item avisa os dois módulos.
  const dados = texto("erva-doce");
  const documento = await receber(dados);
  await apagarNoDrive(documento);
  expect(
    await ambiente.comoAdmin(
      "SELECT DISTINCT kind, entity_type FROM jobs WHERE owner_id = $1 AND entity_id = $2 ORDER BY kind, entity_type",
      [a.titular, documento],
    ),
  ).toEqual([
    { kind: "busca", entity_type: "itemDoDrive" },
    { kind: "reunioes", entity_type: "itemDoDrive" },
  ]);
  await fila("busca", "reunioes");
  for (const consulta of [
    "SELECT entity_id FROM search_entries WHERE owner_id = $1 AND entity_id = $2",
    "SELECT id FROM meeting_search_entries WHERE owner_id = $1 AND transcript_id = $2",
    "SELECT id FROM drive_transcripts WHERE owner_id = $1 AND id = $2",
  ]) {
    expect(await ambiente.comoAdmin(consulta, [a.titular, documento]), consulta).toEqual([]);
  }
  expect((await publicar(dados)).status).toBe(410);
});

it.each([
  ["busca", "reunioes"],
  ["reunioes", "busca"],
] as const)("a retirada não volta ao índice com %s antes de %s", async (primeiro, segundo) => {
  const dados = texto("falaunicaaprova", { title: "TituloUnicoDaProva" });
  const documento = await receber(dados);
  await fila("reunioes");
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, documento],
    ),
  ).not.toEqual([]);
  await ambiente.comoAdmin(
    `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
       VALUES ($1, 'arquivo', $2, ' titulounicodaprova', ' titulounicodaprova', $3)
       ON CONFLICT (owner_id, entity_type, entity_id) DO UPDATE
       SET title_words=excluded.title_words, words=excluded.words, changed_at=excluded.changed_at`,
    [a.titular, documento, ambiente.relogio.agora()],
  );
  await apagarNoDrive(documento);
  const trabalhos = await ambiente.comoAdmin<{ kind: string; entity_type: string; dados: unknown }>(
    `SELECT kind, entity_type, to_jsonb(j) AS dados FROM jobs j
       WHERE owner_id=$1 AND entity_id=$2 AND entity_type='itemDoDrive'
         AND kind IN ('busca','reunioes')
       ORDER BY kind, id`,
    [a.titular, documento],
  );
  expect(trabalhos.map(({ kind, entity_type }) => ({ kind, entity_type }))).toEqual([
    { kind: "busca", entity_type: "itemDoDrive" },
    { kind: "busca", entity_type: "itemDoDrive" },
    { kind: "reunioes", entity_type: "itemDoDrive" },
    { kind: "reunioes", entity_type: "itemDoDrive" },
  ]);
  const conteudoDaFila = JSON.stringify(trabalhos);
  expect(conteudoDaFila).not.toContain(dados.title);
  expect(conteudoDaFila).not.toContain("falaunicaaprova");
  const semTrechos = () =>
    ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, documento],
    );
  const arquivos = () =>
    ambiente.comoAdmin("SELECT entity_id FROM search_entries WHERE owner_id=$1 AND entity_id=$2", [
      a.titular,
      documento,
    ]);
  const buscar = async (termo: string) => {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ termo }),
      }),
    );
    expect(resposta.status).toBe(200);
    return JSON.stringify(await resposta.json());
  };
  const naoAparece = async () => {
    for (const termo of ["falaunicaaprova", "titulounicodaprova"]) {
      expect(await buscar(termo)).not.toContain(documento);
    }
  };
  expect(await semTrechos()).toEqual([]);
  await naoAparece();
  await fila(primeiro);
  expect(await semTrechos()).toEqual([]);
  await naoAparece();
  if (primeiro === "busca") expect(await arquivos()).toEqual([]);
  await fila(segundo);
  expect(await semTrechos()).toEqual([]);
  expect(await arquivos()).toEqual([]);
  await naoAparece();
  const finais = await ambiente.comoAdmin<{ kind: string; status: string; attempts: number }>(
    `SELECT kind, status, attempts FROM jobs
       WHERE owner_id=$1 AND entity_id=$2 AND entity_type='itemDoDrive'
         AND kind IN ('busca','reunioes') ORDER BY kind, id`,
    [a.titular, documento],
  );
  expect(finais).toHaveLength(4);
  for (const trabalho of finais) expect(trabalho).toMatchObject({ status: "done", attempts: 1 });
  expect((await publicar(dados)).status).toBe(410);
});

it("a fila de Reuniões conclui sem repetição ao receber pasta ou arquivo comum", async () => {
  const pasta = ambiente.novoId();
  const arquivo = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO stored_objects(owner_id,id,purpose,original_name,created_at)
     VALUES ($1,$2,'drive_comum','Arquivo sintético',now())`,
    [a.titular, arquivo],
  );
  await ambiente.comoAdmin(
    `INSERT INTO drive_entries(owner_id,id,object_id,name,origin,modified_at,channel)
     VALUES ($1,$2,NULL,'Pasta sintética',NULL,now(),'web'),
            ($1,$3,$3,'Arquivo sintético','web',now(),'web')`,
    [a.titular, pasta, arquivo],
  );
  for (const [id, anterior, novo] of [
    [pasta, "Pasta sintética", "Pasta renomeada"],
    [arquivo, "Arquivo sintético", "Arquivo renomeado"],
  ]) {
    const { corpo } = await a.comando("editarItemDoDrive", {
      entity_id: id,
      observed_version: 1,
      changes: { name: { seen: anterior, next: novo } },
    });
    expect(corpo.receipt.result).toBe("applied");
  }
  await fila("reunioes");
  const trabalhos = await ambiente.comoAdmin<{
    entity_id: string;
    status: string;
    attempts: number;
    error_type: string | null;
    error_code: string | null;
  }>(
    `SELECT entity_id,status,attempts,error_type,error_code FROM jobs
     WHERE owner_id=$1 AND kind='reunioes' AND entity_id = ANY($2::uuid[]) ORDER BY entity_id`,
    [a.titular, [pasta, arquivo]],
  );
  expect(trabalhos).toHaveLength(2);
  for (const trabalho of trabalhos) {
    expect(trabalho).toMatchObject({
      status: "done",
      attempts: 1,
      error_type: null,
      error_code: null,
    });
  }
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=ANY($2::uuid[])",
      [a.titular, [pasta, arquivo]],
    ),
  ).toEqual([]);
});
