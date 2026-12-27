import { createHash } from "node:crypto";
import { fuso } from "@app/base/tempo";
import { criarApiDoTimbro } from "@app/reunioes/servidor";
import type { Contexto } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import casos from "../../../contracts/timbro/v1/casos.json" with { type: "json" };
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

function enviar(
  metodo: string,
  caminho: string,
  token: string | null,
  dados?: unknown,
  chave?: string,
) {
  return api.tratar(
    new Request(`${ORIGEM}${caminho}`, {
      method: metodo,
      headers: {
        "content-type": "application/json",
        ...(chave ? { "idempotency-key": chave } : {}),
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
  expect((await enviar("PUT", caminho(ambiente.novoId()), tokenAOutro, dados)).status).toBe(404);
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

const publicar = (dados: typeof exemplo, chave = ambiente.novoId(), token = tokenA) =>
  enviar("PUT", `/api/v1/timbro/transcripts/${dados.sessionId}`, token, dados, chave);

async function prepararTranscricao(token = tokenA) {
  const dados = { ...exemplo, sessionId: ambiente.novoId(), publicationId: ambiente.novoId() };
  const autorizada = await enviar(
    "PUT",
    caminho(dados.publicationId),
    token,
    manual(dados.sessionId),
  );
  expect(autorizada.status).toBe(200);
  return dados;
}

it.each(casos)("$name no serviço", async ({ kind, body, code }) => {
  const dados = { ...body, sessionId: ambiente.novoId() };
  const publicationId = ambiente.novoId();
  if (kind === "transcript") {
    const autorizada = await enviar("PUT", caminho(publicationId), tokenA, manual(dados.sessionId));
    expect(autorizada.status).toBe(200);
  }

  const resposta =
    kind === "transcript"
      ? await publicar({ ...dados, publicationId } as typeof exemplo)
      : await enviar("PUT", caminho(publicationId), tokenA, dados);
  expect(resposta.status).toBe(code === "calendario_indisponivel" ? 403 : code ? 422 : 200);
  const corpo = await resposta.json();
  if (code) {
    expect(corpo).toEqual({ code, requestId: expect.any(String) });
    const estado = await enviar("GET", caminho(publicationId), tokenA);
    if (kind === "transcript") {
      expect(await estado.json()).toMatchObject({ status: "authorized" });
    } else {
      expect(estado.status).toBe(404);
    }
  } else {
    expect(corpo).toMatchObject({ publicationId, sessionId: dados.sessionId });
  }
});

it.each([true, false])(
  "publica uma vez com pedidos concorrentes (mesma chave: %s)",
  async (mesmaChave) => {
    const dados = await prepararTranscricao();
    const antes = await a.consulta("drive");
    const documentosAntes = new Set<string>(
      antes.corpo.data.items.map(({ id }: { id: string }) => id),
    );
    const chave = ambiente.novoId();
    const outra = mesmaChave ? chave : ambiente.novoId();
    const respostas = await Promise.all([
      publicar(dados, chave),
      publicar(Object.fromEntries(Object.entries(dados).reverse()) as typeof dados, outra),
    ]);
    const recibos = [];
    for (const resposta of respostas) {
      expect(resposta.status).toBe(200);
      recibos.push(await resposta.json());
    }
    expect(recibos[0]).toEqual(recibos[1]);
    const esperado = {
      sessionId: dados.sessionId,
      publicationId: dados.publicationId,
      documentId: expect.any(String),
      revision: 1,
      status: "received",
    };
    expect(recibos[0]).toEqual(esperado);
    expect(await (await publicar(dados, chave)).json()).toEqual(recibos[0]);
    expect(await (await publicar(dados)).json()).toEqual(recibos[0]);
    expect(await (await enviar("GET", caminho(dados.publicationId), tokenA)).json()).toEqual(
      recibos[0],
    );
    const drive = await a.consulta("drive");
    expect(
      drive.corpo.data.items.filter(
        ({ id, kind }: { id: string; kind: string }) => kind === "file" && !documentosAntes.has(id),
      ),
    ).toEqual([
      expect.objectContaining({
        id: recibos[0].documentId,
        kind: "file",
        status: "ready",
        media_type: "application/json",
      }),
    ]);
    expect(
      await ambiente.comoAdmin(
        "SELECT status, entity_id FROM jobs WHERE owner_id = $1 AND entity_id = $2",
        [a.titular, recibos[0].documentId],
      ),
    ).toEqual([{ status: "pending", entity_id: recibos[0].documentId }]);
  },
);

it("distingue divergência de chave, de conteúdo e de sessão sem expor a mensagem", async () => {
  const dados = await prepararTranscricao();
  const chave = ambiente.novoId();
  const primeiro = await publicar(dados, chave);
  expect(primeiro.status).toBe(200);
  const outro = { ...dados, title: "Texto sintético alterado" };
  for (const id of [chave, ambiente.novoId()]) {
    const resposta = await publicar(outro, id);
    expect(resposta.status).toBe(409);
    expect(await resposta.json()).toEqual({
      code: "conteudo_diferente",
      requestId: expect.any(String),
    });
  }
  const publicacaoAlheia = await publicar(dados, ambiente.novoId(), tokenB);
  expect(publicacaoAlheia.status).toBe(404);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(outro.title);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(exemplo.utterances[0]?.text);
  const atual = await enviar("GET", caminho(dados.publicationId), tokenA);
  expect(await atual.json()).toEqual(await primeiro.json());
});

it("interrompe o fluxo ao ultrapassar o teto sem comprimento declarado", async () => {
  const dados = await prepararTranscricao();
  let leituras = 0;
  let cancelado = false;
  const corpo = new ReadableStream<Uint8Array>({
    pull(controlador) {
      leituras++;
      controlador.enqueue(new Uint8Array(1_000_001).fill(32));
    },
    cancel() {
      cancelado = true;
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${tokenA}`,
        "content-type": "application/json",
        "idempotency-key": ambiente.novoId(),
      },
      body: corpo,
      duplex: "half",
    } as RequestInit),
  );
  expect(resposta.status).toBe(413);
  expect(await resposta.json()).toEqual({
    code: "tamanho_excedido",
    requestId: expect.any(String),
  });
  expect(cancelado).toBe(true);
  expect(leituras).toBeLessThanOrEqual(5);
  expect(await (await enviar("GET", caminho(dados.publicationId), tokenA)).json()).toMatchObject({
    status: "authorized",
  });
});

it("recebe no serviço quatro horas de fala sintética", async () => {
  const dados = await prepararTranscricao();
  const amostra = {
    ...dados,
    durationMs: 14_400_000,
    gaps: [],
    utterances: Array.from({ length: 3600 }, (_, indice) => ({
      id: `00000000-0000-4000-8000-${indice.toString(16).padStart(12, "0")}`,
      speakerId: "s1",
      startMs: indice * 4000,
      endMs: (indice + 1) * 4000,
      text: "A revisão do plano segue amanhã; cada área terá um ponto de atenção sintético. ",
      flags: [],
    })),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(amostra)).byteLength;
  const inicio = performance.now();
  const resposta = await publicar(amostra);
  const duracao = Math.round(performance.now() - inicio);
  expect(resposta.status).toBe(200);
  expect(bytes).toBe(736_436);
  console.info(JSON.stringify({ bytes, duracao_ms: duracao, reuniao_ms: amostra.durationMs }));
});

it("o Drive e a publicação respeitam exportação, exclusão e a conta de origem", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, "timbro-dados-da-conta");
  const dados = await prepararTranscricao(token);
  const envio = await publicar(dados, ambiente.novoId(), token);
  expect(envio.status).toBe(200);
  const { documentId } = await envio.json();
  const arquivos = MODULOS.find(({ id }) => id === "arquivos");
  const reunioes = MODULOS.find(({ id }) => id === "reunioes");
  if (!arquivos || !reunioes) throw new Error("Falta módulo na montagem.");
  const exportarArquivos =
    "exportar" in arquivos.dadosDaConta ? arquivos.dadosDaConta.exportar : undefined;
  const exportarReunioes =
    "exportar" in reunioes.dadosDaConta ? reunioes.dadosDaConta.exportar : undefined;
  if (typeof exportarArquivos === "undefined" || typeof exportarReunioes === "undefined")
    throw new Error("Falta exportação dos módulos na montagem.");

  const comoPessoa = <T>(pessoa: Pessoa, acao: (contexto: Contexto) => Promise<T>) =>
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      acao({ banco, titular: pessoa.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() }),
    );
  const dadosDe = async (titular: Pessoa) => ({
    arquivos: await comoPessoa(titular, exportarArquivos),
    reunioes: await comoPessoa(titular, exportarReunioes),
  });
  expect(await dadosDe(pessoa)).toMatchObject({
    arquivos: { transcripts: [{ id: documentId, content: dados }] },
    reunioes: {
      publications: [
        { id: dados.publicationId, document_id: documentId, mode: "manual", notice_version: "1" },
      ],
    },
  });
  expect(await dadosDe(b)).toMatchObject({
    arquivos: { transcripts: [] },
    reunioes: { publications: [] },
  });

  await comoPessoa(pessoa, async (contexto) => {
    await arquivos.dadosDaConta.excluirDoTitular(contexto);
    await reunioes.dadosDaConta.excluirDoTitular(contexto);
  });
  expect(await dadosDe(pessoa)).toMatchObject({
    arquivos: { transcripts: [] },
    reunioes: { publications: [] },
  });
  expect((await enviar("GET", caminho(dados.publicationId), token)).status).toBe(404);
});

it("pode suspender o recebimento enquanto preserva o estado de publicações anteriores", async () => {
  const dados = await prepararTranscricao();
  expect((await publicar(dados)).status).toBe(200);
  const desligada = criarApiDoTimbro(ambiente.fontes, { recebimentoAtivo: false });
  const pedido = new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${tokenA}`,
      "content-type": "application/json",
      "idempotency-key": ambiente.novoId(),
    },
    body: JSON.stringify(dados),
  });
  expect((await desligada.tratar(pedido)).status).toBe(503);
  const estado = await desligada.tratar(
    new Request(`${ORIGEM}${caminho(dados.publicationId)}`, {
      headers: { authorization: `Bearer ${tokenA}` },
    }),
  );
  expect(await estado.json()).toMatchObject({ status: "received" });
});

it("recupera o recibo quando a simulação derruba a resposta após gravar", async () => {
  const dados = await prepararTranscricao();
  const { comFalhasProgramadas } = await import("@app/reunioes/servidor");
  const perda = comFalhasProgramadas(api.tratar, ["resposta_perdida"]);
  const chave = ambiente.novoId();
  const pedido = () =>
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${tokenA}`,
        "content-type": "application/json",
        "idempotency-key": chave,
      },
      body: JSON.stringify(dados),
    });
  await expect(perda(pedido())).rejects.toThrow(TypeError);
  const consulta = await enviar("GET", caminho(dados.publicationId), tokenA);
  const reenvio = await perda(pedido());
  expect(reenvio.status).toBe(200);
  expect(await reenvio.json()).toEqual(await consulta.json());
});

it("a cópia eliminada da lixeira do Drive não retorna num reenvio antigo", async () => {
  const dados = await prepararTranscricao();
  const chave = ambiente.novoId();
  const primeira = await publicar(dados, chave);
  expect(primeira.status).toBe(200);
  const { documentId } = await primeira.json();
  const descarte = await a.comando("excluirItemDoDrive", {
    entity_id: documentId,
    observed_version: 1,
  });
  expect(descarte.corpo.receipt.result).toBe("applied");
  const esvaziar = await a.comando("esvaziarLixeiraDoDrive", {
    entity_id: documentId,
    observed_version: 2,
  });
  expect(esvaziar.corpo.receipt.result).toBe("applied");
  expect(
    await ambiente.comoAdmin("SELECT id FROM jobs WHERE owner_id = $1 AND entity_id = $2", [
      a.titular,
      documentId,
    ]),
  ).toEqual([]);
  const reenvio = await publicar(dados, chave);
  expect(reenvio.status).toBe(410);
  expect(await reenvio.json()).toMatchObject({ code: "publicacao_retirada" });
  const estado = await enviar("GET", caminho(dados.publicationId), tokenA);
  const repetida = await enviar(
    "PUT",
    caminho(dados.publicationId),
    tokenA,
    manual(dados.sessionId),
  );
  const estadoAtual = await estado.json();
  expect(await repetida.json()).toEqual(estadoAtual);
  expect(estadoAtual).toEqual({
    publicationId: dados.publicationId,
    sessionId: dados.sessionId,
    status: "revoked",
  });
});

it("reutiliza o destino do Drive quando um arquivo ocupa o nome Reuniões", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, "timbro-destino-ocupado");
  const primeiro = await prepararTranscricao(token);
  const publicada = await publicar(primeiro, ambiente.novoId(), token);
  expect(publicada.status).toBe(200);
  const { documentId } = await publicada.json();
  const drive = await pessoa.consulta("drive");
  const pasta = drive.corpo.data.items.find(
    (item: { kind: string; name: string }) => item.kind === "folder" && item.name === "Reuniões",
  );
  const renomear = await pessoa.comando("editarItemDoDrive", {
    entity_id: pasta.id,
    observed_version: 1,
    changes: { name: { seen: "Reuniões", next: "Origem sintética" } },
  });
  expect(renomear.corpo.receipt.result).toBe("applied");
  const mover = await pessoa.comando("editarItemDoDrive", {
    entity_id: documentId,
    observed_version: 1,
    changes: {
      name: { seen: primeiro.title, next: "Reuniões" },
      parent_id: { seen: pasta.id, next: null },
    },
  });
  expect(mover.corpo.receipt.result).toBe("applied");

  const recebidos: string[] = [];
  for (let vez = 0; vez < 2; vez++) {
    const dados = await prepararTranscricao(token);
    const resposta = await publicar(dados, ambiente.novoId(), token);
    expect(resposta.status).toBe(200);
    recebidos.push((await resposta.json()).documentId);
  }
  const final = await pessoa.consulta("drive");
  const pais = new Set(
    final.corpo.data.items
      .filter((item: { id: string }) => recebidos.includes(item.id))
      .map((item: { parent_id: string }) => item.parent_id),
  );
  expect(pais.size).toBe(1);
});

it("usa um nome compatível com o Drive quando o título contém caracteres suplementares", async () => {
  const dados = { ...(await prepararTranscricao()), title: "📘".repeat(256) };
  const resposta = await publicar(dados);
  expect(resposta.status).toBe(200);
  const { documentId } = await resposta.json();
  const drive = await a.consulta("drive");
  const item = drive.corpo.data.items.find(({ id }: { id: string }) => id === documentId);
  expect(item.name.length).toBeLessThanOrEqual(255);
  expect(item.name.isWellFormed()).toBe(true);
});

it("recusa chaves repetidas no JSON antes de gravar", async () => {
  const dados = await prepararTranscricao();
  const corpo = JSON.stringify(dados).replace('"revision":1', '"revision":1,"revision":1');
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${tokenA}`,
        "content-type": "application/json",
        "idempotency-key": ambiente.novoId(),
      },
      body: corpo,
    }),
  );
  expect(resposta.status).toBe(400);
  expect(await resposta.json()).toEqual({
    code: "chave_json_duplicada",
    requestId: expect.any(String),
  });
  const estado = await enviar("GET", caminho(dados.publicationId), tokenA);
  expect(await estado.json()).toMatchObject({ status: "authorized" });
});

it("cobra o aceite também com uma credencial Timbro válida", async () => {
  const dados = await prepararTranscricao();
  const sobAceite = criarApiDoTimbro({ ...ambiente.fontes, aceitesExigidos: { termos: 1 } });
  const publicacao = caminho(dados.publicationId);
  const envio = `/api/v1/timbro/transcripts/${dados.sessionId}`;
  const headers = {
    authorization: `Bearer ${tokenA}`,
    "content-type": "application/json",
    "idempotency-key": ambiente.novoId(),
  };
  for (const pedido of [
    new Request(`${ORIGEM}${publicacao}`, { headers }),
    new Request(`${ORIGEM}${publicacao}`, {
      method: "PUT",
      headers,
      body: JSON.stringify(manual(dados.sessionId)),
    }),
    new Request(`${ORIGEM}${envio}`, { method: "PUT", headers, body: JSON.stringify(dados) }),
  ]) {
    const resposta = await sobAceite.tratar(pedido);
    expect(resposta.status).toBe(403);
    expect(await resposta.json()).toEqual({
      code: "aceite_pendente",
      requestId: expect.any(String),
    });
  }
  const atual = await enviar("GET", publicacao, tokenA);
  expect(await atual.json()).toMatchObject({ status: "authorized" });
});

it("cobra aceite antes de conferir o tamanho, a chave ou qualquer byte do corpo", async () => {
  const id = ambiente.novoId();
  const sobAceite = criarApiDoTimbro({ ...ambiente.fontes, aceitesExigidos: { termos: 1 } });
  for (const variacao of [
    { "content-length": "4000001", "idempotency-key": ambiente.novoId() },
    { "idempotency-key": "invalida" },
    { "idempotency-key": ambiente.novoId() },
  ]) {
    let leituras = 0;
    const corpo = new ReadableStream<Uint8Array>(
      {
        pull(controle) {
          leituras++;
          controle.enqueue(new TextEncoder().encode("{"));
          controle.close();
        },
      },
      { highWaterMark: 0 },
    );
    const resposta = await sobAceite.tratar(
      new Request(`${ORIGEM}/api/v1/timbro/transcripts/${id}`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${tokenA}`,
          "content-type": "application/json",
          ...variacao,
        },
        body: corpo,
        duplex: "half",
      } as RequestInit),
    );
    expect(await resposta.json()).toMatchObject({ code: "aceite_pendente" });
    expect(resposta.status).toBe(403);
    expect(leituras).toBe(0);
  }
});

it.each([
  {
    mudanca: "revogação",
    sql: "UPDATE identity.authorized_client SET revoked_at = now() WHERE owner_id = $1 AND client_id = $2",
    status: 401,
    code: "sem_sessao",
  },
  {
    mudanca: "retirada de capacidade",
    sql: "DELETE FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2",
    status: 403,
    code: "sem_permissao",
  },
  {
    mudanca: "fim da sessão",
    sql: 'DELETE FROM identity."session" WHERE "userId" = $1 AND $2::text IS NOT NULL',
    status: 401,
    code: "sem_sessao",
  },
])("recusa $mudanca antes de concluir um envio aberto", async ({ mudanca, sql, status, code }) => {
  const pessoa = await ambiente.pessoa();
  const cliente = `timbro-conferencia-${status}-${ambiente.novoId()}`;
  const token = await clienteDa(pessoa, cliente);
  const dados = await prepararTranscricao(token);
  const chave = ambiente.novoId();
  let mudou = false;
  const corpo = new ReadableStream<Uint8Array>(
    {
      async pull(controle) {
        await ambiente.comoAdmin(sql, [pessoa.titular, cliente]);
        mudou = true;
        controle.enqueue(new TextEncoder().encode(JSON.stringify(dados)));
        controle.close();
      },
    },
    { highWaterMark: 0 },
  );
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "idempotency-key": chave,
      },
      body: corpo,
      duplex: "half",
    } as RequestInit),
  );
  expect(mudou, mudanca).toBe(true);
  expect(resposta.status).toBe(status);
  expect(await resposta.json()).toMatchObject({ code });
  expect(
    await ambiente.comoAdmin("SELECT id FROM drive_entries WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin(
      "SELECT document_id FROM meeting_publications WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, dados.publicationId],
    ),
  ).toEqual([{ document_id: null }]);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_delivery_keys WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, chave],
    ),
  ).toEqual([]);
});

it("recusa pelo HTTP uma lista acima do limite e preserva a autorização", async () => {
  const dados = await prepararTranscricao();
  const fala = exemplo.utterances[0];
  if (!fala) throw new Error("O exemplo precisa ter uma fala");
  const falaComMarcas = { ...fala, flags: ["inaudible", "overlap", "uncertainVoice", "inaudible"] };
  const resposta = await publicar({ ...dados, utterances: [falaComMarcas] });
  expect(resposta.status).toBe(422);
  expect(await resposta.json()).toMatchObject({ code: "lista_grande" });
  expect(await (await enviar("GET", caminho(dados.publicationId), tokenA)).json()).toMatchObject({
    status: "authorized",
  });
});

it("diagnostica um 503 inesperado sem repetir o conteúdo do erro", async () => {
  const erro = Object.assign(new Error("mensagem sintética privada"), { code: "XX000" });
  const falha = criarApiDoTimbro({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => {
        throw erro;
      },
    },
  });
  const resposta = await falha.tratar(new Request(`${ORIGEM}${caminho(ambiente.novoId())}`));
  expect(resposta.status).toBe(503);
  expect(await resposta.json()).toEqual({ code: "indisponivel", requestId: expect.any(String) });
  const nota = ambiente.diagnosticos.at(-1);
  expect(nota?.falha).toEqual({ tipo: "Error", sqlstate: "XX000" });
  expect(JSON.stringify(nota)).not.toContain(erro.message);
});

it("recomeça a conferência quando a retirada de capacidade ainda disputa o bloqueio", async () => {
  const pessoa = await ambiente.pessoa();
  const cliente = "timbro-retirada-em-andamento";
  const token = await clienteDa(pessoa, cliente);
  const dados = await prepararTranscricao(token);
  const tentativa = Promise.withResolvers<void>();
  const sobDisputa = criarApiDoTimbro({
    ...ambiente.fontes,
    banco: {
      ...ambiente.banco,
      async comoPessoa(titular, acao) {
        try {
          return await ambiente.banco.comoPessoa(titular, acao);
        } catch (erro) {
          tentativa.resolve();
          throw erro;
        }
      },
    },
  });
  const alteracao = await ambiente.banco.conexoes.connect();
  try {
    await alteracao.query("BEGIN");
    await alteracao.query(
      "DELETE FROM identity.client_capability WHERE owner_id = $1 AND client_id = $2",
      [pessoa.titular, cliente],
    );
    const inicio = performance.now();
    const resposta = sobDisputa.tratar(
      new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "idempotency-key": ambiente.novoId(),
        },
        body: JSON.stringify(dados),
      }),
    );
    await Promise.race([
      tentativa.promise,
      resposta.then(() => {
        throw new Error("A transação terminou sem devolver os bloqueios e tentar de novo.");
      }),
    ]);
    expect(performance.now() - inicio).toBeLessThan(1_500);
    await alteracao.query("COMMIT");
    const recusada = await resposta;
    expect(recusada.status).toBe(403);
    expect(await recusada.json()).toMatchObject({ code: "sem_permissao" });
    expect((await pessoa.consulta("drive")).corpo.data.items).toEqual([]);
  } finally {
    await alteracao.query("ROLLBACK");
    alteracao.release();
  }
});

async function criarPastaDeReunioes(pessoa: Pessoa, quantidade: number) {
  const raiz = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reuniões', now(), 'web')",
    [pessoa.titular, raiz],
  );
  await preencherPasta(pessoa, raiz, quantidade);
  return raiz;
}

async function preencherPasta(pessoa: Pessoa, pai: string, quantidade: number) {
  await ambiente.comoAdmin(
    `INSERT INTO drive_entries (owner_id, id, parent_id, name, modified_at, channel)
     SELECT $1, gen_random_uuid(), $2, 'Pasta sintética ' || numero, now(), 'web'
     FROM generate_series(1, $3) AS numero`,
    [pessoa.titular, pai, quantidade],
  );
}

it("divide Reuniões por mês aos 400 itens e escolhe de novo após encher ou alterar a subpasta", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, "timbro-pasta-do-mes");
  const raiz = await criarPastaDeReunioes(pessoa, 399);
  const enviarReuniao = async () => {
    const dados = { ...(await prepararTranscricao(token)), startedAt: "2026-12-26T10:00:00Z" };
    const resposta = await publicar(dados, ambiente.novoId(), token);
    expect(resposta.status).toBe(200);
    return (await resposta.json()).documentId as string;
  };
  const entradas = async () =>
    (await pessoa.consulta("drive")).corpo.data.items as {
      id: string;
      name: string;
      parent_id: string;
      trash_id: string | null;
    }[];
  const direto = await enviarReuniao();
  expect((await entradas()).find(({ id }) => id === direto)?.parent_id).toBe(raiz);

  const dois = await Promise.all([enviarReuniao(), enviarReuniao()]);
  const depois = await entradas();
  const pastasDoMes = depois.filter(
    ({ name, parent_id }) => name === "2026-12" && parent_id === raiz,
  );
  expect(pastasDoMes).toHaveLength(1);
  const mes = pastasDoMes[0]?.id;
  if (!mes) throw new Error("Faltou a pasta do mês.");
  for (const arquivo of dois) {
    expect(depois.find(({ id }) => id === arquivo)?.parent_id).toBe(mes);
  }
  await preencherPasta(pessoa, mes, 498);

  const pastaDo = async (arquivo: string) => {
    const itens = await entradas();
    const pai = itens.find(({ id }) => id === arquivo)?.parent_id;
    const pasta = itens.find(({ id }) => id === pai);
    if (!pasta) throw new Error("Faltou a subpasta do documento.");
    return pasta;
  };

  const segunda = await pastaDo(await enviarReuniao());
  expect(segunda).toMatchObject({ name: "2026-12 (2)", parent_id: raiz });
  const renomeou = await pessoa.comando("editarItemDoDrive", {
    entity_id: segunda.id,
    observed_version: 1,
    changes: { name: { seen: segunda.name, next: "Arquivo sintético do mês" } },
  });
  expect(renomeou.corpo.receipt.result).toBe("applied");
  const recriada = await pastaDo(await enviarReuniao());
  expect(recriada.name).toBe(segunda.name);
  expect(recriada.id).not.toBe(segunda.id);

  const descartou = await pessoa.comando("excluirItemDoDrive", {
    entity_id: recriada.id,
    observed_version: 1,
  });
  expect(descartou.corpo.receipt.result).toBe("applied");
  const proxima = await pastaDo(await enviarReuniao());
  expect(proxima.name).toBe(recriada.name);
  expect(proxima.id).not.toBe(recriada.id);
});

it("orienta a liberar espaço se Reuniões estiver cheia e sem subpasta disponível", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, "timbro-drive-sem-espaco");
  await criarPastaDeReunioes(pessoa, 500);
  const dados = await prepararTranscricao(token);
  const resposta = await publicar(dados, ambiente.novoId(), token);
  expect(resposta.status).toBe(409);
  expect(await resposta.json()).toMatchObject({
    code: "drive_indisponivel",
    message: "Libere espaço na pasta Reuniões no Drive e tente enviar novamente.",
  });
  expect(await (await enviar("GET", caminho(dados.publicationId), token)).json()).toMatchObject({
    status: "authorized",
  });
});
