// A republicação sob concorrência: dois Macs, autorizações abandonadas, a lixeira, a leitura em
// partes, o diagnóstico e a cópia restaurada (TB03-01).
import { createHash } from "node:crypto";
import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { catalogoDeDiagnostico, filtrarDiagnostico } from "@app/servidor/diagnostico";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";

type Texto = typeof exemplo;
let ambiente: Ambiente;
let api: ReturnType<typeof criarApiDoTimbro>;
let pessoa: Pessoa;
let macUm: string;
let macDois: string;
const notas: unknown[] = [];

/** Sem aparelho pareado, o serviço distingue a instalação pelo cliente: basta para a regra. */
async function clienteDa(nome: string) {
  const token = `token_concorrencia_${nome}`;
  const codigo = `codigo-concorrencia-${nome}`;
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
    "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'transcricoes.publicar')",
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
  api = criarApiDoTimbro({ ...ambiente.fontes, registrar: (nota) => notas.push(nota) });
  pessoa = await ambiente.pessoa();
  macUm = await clienteDa("timbro-concorrencia-um");
  macDois = await clienteDa("timbro-concorrencia-dois");
});
afterAll(() => ambiente?.fechar());

const pedir = (caminho: string, token: string, dados: unknown, chave?: string) =>
  api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/${caminho}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(chave && { "idempotency-key": chave }),
      },
      body: JSON.stringify(dados),
    }),
  );

async function autorizar(token: string, base: Texto, revision: number, takeOver?: boolean) {
  const texto = { ...base, publicationId: ambiente.novoId(), revision };
  const resposta = await pedir(`publications/${texto.publicationId}`, token, {
    mode: "manual",
    sessionId: base.sessionId,
    noticeVersion: "1",
    revision,
    ...(takeOver !== undefined && { takeOver }),
  });
  return { texto, status: resposta.status, corpo: await resposta.json() };
}

const enviar = (token: string, texto: Texto) =>
  pedir(`transcripts/${texto.sessionId}`, token, texto, ambiente.novoId());

async function primeira(base: Partial<Texto> = {}) {
  const { texto } = await autorizar(
    macUm,
    { ...exemplo, ...base, sessionId: ambiente.novoId() },
    1,
  );
  const resposta = await enviar(macUm, texto);
  expect(resposta.status).toBe(200);
  return { texto, documento: (await resposta.json()).documentId as string };
}

const guardado = async (documento: string) =>
  (
    await ambiente.comoAdmin(
      `SELECT t.version, t.content->>'title' AS titulo, e.trash_id IS NOT NULL AS lixeira
       FROM drive_transcripts t JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
       WHERE t.owner_id = $1 AND t.id = $2`,
      [pessoa.titular, documento],
    )
  )[0];

it("dois Macs na mesma revisão ao mesmo tempo: uma entra, a outra é antiga", async () => {
  for (let volta = 0; volta < 5; volta++) {
    const { texto, documento } = await primeira();
    const um = await autorizar(macUm, { ...texto, title: "Do primeiro" }, 2);
    const dois = await autorizar(macDois, { ...texto, title: "Do segundo" }, 2, true);
    expect([um.status, dois.status]).toEqual([200, 200]);
    const respostas = await Promise.all([enviar(macUm, um.texto), enviar(macDois, dois.texto)]);
    expect(respostas.map(({ status }) => status).sort()).toEqual([200, 409]);
    const perdeu = respostas.find(({ status }) => status === 409);
    expect(await perdeu?.json()).toMatchObject({ code: "revisao_antiga", currentRevision: 2 });
    expect(await guardado(documento)).toMatchObject({
      version: 2,
      titulo: respostas[0]?.status === 200 ? "Do primeiro" : "Do segundo",
    });
  }
});

it("autorizações abandonadas não travam, não duplicam e a troca velha não vale depois", async () => {
  const { texto, documento } = await primeira();
  const trocaVelha = await autorizar(macDois, texto, 2, true);
  const abandonadas = [await autorizar(macUm, texto, 2), await autorizar(macUm, texto, 2)];
  const usada = await autorizar(macUm, texto, 2);
  expect((await enviar(macUm, usada.texto)).status).toBe(200);
  const terceira = await autorizar(macUm, texto, 3);
  expect((await enviar(macUm, terceira.texto)).status).toBe(200);

  for (const [token, parada] of [
    [macDois, trocaVelha],
    [macUm, abandonadas[0]],
    [macUm, abandonadas[1]],
  ] as const) {
    const resposta = await enviar(token, parada?.texto as Texto);
    expect(await resposta.json()).toMatchObject({ code: "revisao_antiga", currentRevision: 3 });
  }
  expect(await guardado(documento)).toMatchObject({ version: 3 });
  // O emissor segue o mesmo: a troca que não entregou texto não mudou nada.
  expect((await autorizar(macDois, texto, 4)).corpo).toMatchObject({ code: "outro_emissor" });
  const recebidas = await ambiente.comoAdmin(
    `SELECT version, count(*)::int AS n, count(DISTINCT document_id)::int AS documentos
     FROM meeting_publications WHERE owner_id = $1 AND session_id = $2 AND document_id IS NOT NULL
     GROUP BY version ORDER BY version`,
    [pessoa.titular, texto.sessionId],
  );
  expect(recebidas).toEqual([1, 2, 3].map((version) => ({ version, n: 1, documentos: 1 })));
});

it("na lixeira a revisão entra sem tirar de lá, e restaurar mostra a nova", async () => {
  const { texto, documento } = await primeira();
  const exclusao = await pessoa.comando("excluirItemDoDrive", {
    entity_id: documento,
    observed_version: 1,
  });
  expect(exclusao.corpo.receipt.result).toBe("applied");
  const segunda = await autorizar(macUm, { ...texto, title: "Corrigida na lixeira" }, 2);
  expect((await enviar(macUm, segunda.texto)).status).toBe(200);
  expect(await guardado(documento)).toEqual({
    version: 2,
    titulo: "Corrigida na lixeira",
    lixeira: true,
  });
  expect((await pessoa.consulta("detalheDaTranscricao", { id: documento })).status).toBe(404);
  await ambiente.comoAdmin(
    "UPDATE drive_entries SET trash_id = NULL, deleted_at = NULL WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, documento],
  );
  const cabecalho = await pessoa.consulta("detalheDaTranscricao", { id: documento });
  expect(cabecalho.corpo.data).toMatchObject({ revision: 2, title: "Corrigida na lixeira" });
});

it("a leitura em partes percebe que o texto mudou no meio", async () => {
  const modelo = exemplo.utterances[0];
  if (!modelo) throw new Error("Exemplo sem fala.");
  const falas = Array.from({ length: 250 }, (_, i) => ({
    ...modelo,
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    startMs: i,
    endMs: i + 1,
    text: `Fala sintética ${i + 1}`,
  }));
  const { texto, documento } = await primeira({ utterances: falas, gaps: [] });
  const cabecalho = await pessoa.consulta("detalheDaTranscricao", { id: documento });
  const pagina = await pessoa.consulta("trechosDaTranscricao", { id: documento, offset: "0" });
  const segunda = await autorizar(
    macUm,
    { ...texto, utterances: falas.map((fala) => ({ ...fala, text: `${fala.text}, corrigida` })) },
    2,
  );
  expect((await enviar(macUm, segunda.texto)).status).toBe(200);
  const resto = await pessoa.consulta("trechosDaTranscricao", {
    id: documento,
    offset: String(pagina.corpo.data.nextOffset),
  });
  // Ou a página diz de que revisão é, ou é recusada. Hoje vem texto da 2 sob o cabeçalho da 1.
  expect(cabecalho.corpo.data.revision).toBe(1);
  expect(resto.status !== 200 || resto.corpo.data.revision === 2).toBe(true);
});

it("o recebimento e a recusa por antiguidade chegam ao diagnóstico, sem texto", async () => {
  notas.length = 0;
  const { texto } = await primeira({ title: "Título que não pode sair" });
  expect((await enviar(macUm, texto)).status).toBe(409);
  expect(notas).toHaveLength(3);
  expect(JSON.stringify(notas)).not.toMatch(/Título que não pode sair|Participante|s[12]"/);
  const catalogo = catalogoDeDiagnostico(MODULOS);
  const aceitas = notas.map((nota) => filtrarDiagnostico(nota, catalogo));
  expect(aceitas.map((nota) => nota?.codigo ?? null)).toEqual(["ok", "ok", "revisao_antiga"]);
});

it("a recusa da reunião retirada chega ao diagnóstico", () => {
  const catalogo = catalogoDeDiagnostico(MODULOS);
  const nota = {
    evento: "comando",
    nome: "publicacaoDeTranscricao",
    canal: "timbro",
    codigo: "reuniao_retirada",
    duracao_ms: 1,
    request_id: "5ad3a3a0-0000-4000-8000-000000000001",
  };
  expect(filtrarDiagnostico(nota, catalogo)?.codigo).toBe("reuniao_retirada");
});

it("a revisão pulada informa a atual, de onde o aplicativo volta a contar", async () => {
  const { texto } = await primeira();
  expect((await autorizar(macUm, texto, 3)).corpo).toMatchObject({
    code: "revisao_indisponivel",
    currentRevision: 1,
  });
  // Uma reunião que o destino não tem, como depois de restaurar uma cópia anterior a ela.
  const perdida = { ...texto, sessionId: ambiente.novoId() };
  expect((await autorizar(macUm, perdida, 2)).corpo).toMatchObject({
    code: "revisao_indisponivel",
    currentRevision: 0,
  });
});
