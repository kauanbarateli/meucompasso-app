import { createHash } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import {
  bytesDeTranscricao,
  criarApiDoTimbro,
  criarReunioesNoServidor,
  gravacoesDeTranscricao,
  type RegistroDeRetiradas,
} from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import type { Contexto } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import casos from "../../../contracts/timbro/v1/casos.json" with { type: "json" };
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";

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
      "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'transcricoes.publicar'), ($1, $2, 'transcricoes.retirar')",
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
  // Outra publicação da mesma sessão é permitida: autorização sem texto não reserva a revisão.
  expect((await enviar("PUT", caminho(ambiente.novoId()), tokenAOutro, dados)).status).toBe(200);
  expect((await enviar("GET", caminho(id), tokenA)).status).toBe(200);
});

it.each(["GET", "DELETE"] as const)(
  "a rota Timbro %s trata publicação alheia como inexistente e preserva a dona",
  async (metodo) => {
    const id = ambiente.novoId();
    expect((await enviar("PUT", caminho(id), tokenA, manual(ambiente.novoId()))).status).toBe(200);
    const linhas = () =>
      ambiente.comoAdmin("SELECT * FROM meeting_publications WHERE owner_id = $1 ORDER BY id", [
        a.titular,
      ]);
    const antes = await linhas();
    expect(antes.length).toBeGreaterThan(0);
    vi.doMock("../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../servidor/montagem.ts")>()),
      montagem: () => ({ fontes: ambiente.fontes }),
    }));
    try {
      const rota = await import("../app/api/v1/timbro/[...caminho]/route.ts");
      const pedir = (alvo: string) =>
        rota[metodo](
          new Request(`${ORIGEM}${caminho(alvo)}`, {
            method: metodo,
            headers: { authorization: `Bearer ${tokenB}` },
          }),
        );
      const alheia = await pedir(id);
      const ausente = await pedir(ambiente.novoId());
      expect(alheia.status).toBe(404);
      expect(ausente.status).toBe(404);
      const normalizar = ({ requestId: _pedido, ...corpo }: Record<string, unknown>) => corpo;
      expect(normalizar((await alheia.json()) as Record<string, unknown>)).toEqual(
        normalizar((await ausente.json()) as Record<string, unknown>),
      );
      expect(await linhas()).toEqual(antes);
    } finally {
      vi.doUnmock("../servidor/montagem.ts");
    }
  },
);

it("o envio Timbro não usa autorização de outra conta", async () => {
  const sessionId = ambiente.novoId();
  const publicacao = ambiente.novoId();
  expect((await enviar("PUT", caminho(publicacao), tokenA, manual(sessionId))).status).toBe(200);
  const linhas = () =>
    ambiente.comoAdmin("SELECT * FROM meeting_publications WHERE owner_id = $1 ORDER BY id", [
      a.titular,
    ]);
  const antes = await linhas();
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    montagem: () => ({ fontes: ambiente.fontes }),
  }));
  try {
    const { PUT } = await import("../app/api/v1/timbro/[...caminho]/route.ts");
    const enviarPara = (publicationId: string) =>
      PUT(
        new Request(`${ORIGEM}/api/v1/timbro/transcripts/${sessionId}`, {
          method: "PUT",
          headers: {
            authorization: `Bearer ${tokenB}`,
            "content-type": "application/json",
            "idempotency-key": ambiente.novoId(),
          },
          body: JSON.stringify({ ...exemplo, sessionId, publicationId }),
        }),
      );
    const alheia = await enviarPara(publicacao);
    const ausente = await enviarPara(ambiente.novoId());
    expect(alheia.status).toBe(404);
    expect(ausente.status).toBe(alheia.status);
    const normalizar = ({ requestId: _pedido, ...corpo }: Record<string, unknown>) => corpo;
    expect(normalizar((await alheia.json()) as Record<string, unknown>)).toEqual(
      normalizar((await ausente.json()) as Record<string, unknown>),
    );
    expect(await linhas()).toEqual(antes);
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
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
  // O caso do contrato valida a forma; esta bancada não tem instalação, regra nem ocorrência.
  // A autorização completa e seu isolamento são provados em pareamento-timbro.banco.test.ts.
  const codeDoServico =
    !code && kind === "authorization" && "mode" in body && body.mode === "calendar"
      ? "calendario_indisponivel"
      : code;
  expect(resposta.status).toBe(
    codeDoServico === "calendario_indisponivel" ? 403 : codeDoServico ? 422 : 200,
  );
  const corpo = await resposta.json();
  if (codeDoServico) {
    expect(corpo).toEqual({ code: codeDoServico, requestId: expect.any(String) });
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
    // Com outra chave, a segunda a chegar já encontra a revisão recebida.
    expect(respostas.map(({ status }) => status).sort()).toEqual(
      mesmaChave ? [200, 200] : [200, 409],
    );
    const vencedora = respostas[0]?.status === 200 ? chave : outra;
    const recibos = [];
    for (const resposta of respostas) {
      const corpo = await resposta.json();
      if (resposta.status === 200) recibos.push(corpo);
      else expect(corpo).toMatchObject({ code: "revisao_antiga", currentRevision: 1 });
    }
    for (const recibo of recibos) expect(recibo.documentId).toBe(recibos[0].documentId);
    const esperado = {
      sessionId: dados.sessionId,
      publicationId: dados.publicationId,
      documentId: expect.any(String),
      revision: 1,
      status: "received",
    };
    expect(recibos[0]).toEqual(esperado);
    expect(await (await publicar(dados, vencedora)).json()).toEqual(recibos[0]);
    expect(await (await publicar(dados)).json()).toMatchObject({
      code: "revisao_antiga",
      currentRevision: 1,
    });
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

it("a transcrição recebida avisa quem acompanha regra pessoal (MC25-03)", async () => {
  const chegadas: string[] = [];
  const comAviso = criarApiDoTimbro(ambiente.fontes, {
    aoChegarTranscricao: async (contexto, documento) => {
      chegadas.push(`${contexto.titular} ${documento}`);
    },
  });
  const dados = await prepararTranscricao();
  const resposta = await comAviso.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/transcripts/${dados.sessionId}`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "idempotency-key": ambiente.novoId(),
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify(dados),
    }),
  );
  expect(resposta.status).toBe(200);
  const { documentId } = await resposta.json();
  expect(chegadas).toEqual([`${a.titular} ${documentId}`]);
});

it("distingue divergência de chave, de conteúdo e de sessão sem expor a mensagem", async () => {
  const dados = await prepararTranscricao();
  const chave = ambiente.novoId();
  const primeiro = await publicar(dados, chave);
  expect(primeiro.status).toBe(200);
  const outro = { ...dados, title: "Texto sintético alterado" };
  for (const [id, code] of [
    [chave, "conteudo_diferente"],
    [ambiente.novoId(), "revisao_antiga"],
  ] as const) {
    const resposta = await publicar(outro, id);
    expect(resposta.status).toBe(409);
    expect(await resposta.json()).toMatchObject({ code, requestId: expect.any(String) });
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
  const recebida = await prepararTranscricao();
  const dados = {
    ...recebida,
    utterances: recebida.utterances.map((fala, indice) =>
      indice === 0 ? { ...fala, text: `${fala.text} buscaderetiradasintetica` } : fala,
    ),
  };
  const chave = ambiente.novoId();
  const primeira = await publicar(dados, chave);
  expect(primeira.status).toBe(200);
  const { documentId } = await primeira.json();
  // Uma entrada atrasada é possível: a busca deve limpá-la depois que o Drive avisar.
  await ambiente.comoAdmin(
    `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
     VALUES ($1, 'arquivo', $3, ' sintético', ' sintético', $4),
            ($2, 'arquivo', $3, ' sintético', ' sintético', $4)`,
    [a.titular, b.titular, documentId, ambiente.relogio.agora()],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_search_entries (owner_id, transcript_id, id, source_revision, words)
     VALUES ($1, $2, $3, 1, ' buscaderetiradasintetica')`,
    [a.titular, documentId, dados.utterances[0]?.id],
  );
  const buscarTrecho = async () => {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ termo: "buscaderetiradasintetica" }),
      }),
    );
    expect(resposta.status).toBe(200);
    return JSON.stringify(await resposta.json());
  };
  expect(await buscarTrecho()).toContain(documentId);
  const descarte = await a.comando("excluirItemDoDrive", {
    entity_id: documentId,
    observed_version: 1,
  });
  expect(descarte.corpo.receipt.result).toBe("applied");
  // Lixeira preserva a cópia para restauração, mas ela deixa de aparecer imediatamente na busca.
  expect(await buscarTrecho()).not.toContain(documentId);
  expect(
    (
      await ambiente.comoAdmin(
        "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
        [a.titular, documentId],
      )
    ).length,
  ).toBeGreaterThan(0);
  const esvaziar = await a.comando("esvaziarLixeiraDoDrive", {
    entity_id: documentId,
    observed_version: 2,
  });
  expect(esvaziar.corpo.receipt.result).toBe("applied");
  // O preparo de Reuniões saiu junto da transcrição; os avisos da busca ainda precisam rodar.
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM jobs WHERE owner_id=$1 AND entity_id=$2 AND kind='reunioes' AND entity_type='transcricao'",
      [a.titular, documentId],
    ),
  ).toEqual([]);
  const trabalhos = await ambiente.comoAdmin<{ kind: string; entity_type: string; status: string }>(
    "SELECT kind, entity_type, status FROM jobs WHERE owner_id = $1 AND entity_id = $2 ORDER BY kind, id",
    [a.titular, documentId],
  );
  expect(trabalhos).toEqual([
    { kind: "busca", entity_type: "itemDoDrive", status: "pending" },
    { kind: "busca", entity_type: "itemDoDrive", status: "pending" },
    { kind: "reunioes", entity_type: "itemDoDrive", status: "pending" },
    { kind: "reunioes", entity_type: "itemDoDrive", status: "pending" },
  ]);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id = $1 AND transcript_id = $2",
      [a.titular, documentId],
    ),
  ).toEqual([]);
  const busca = MODULOS.find(({ id }) => id === "busca");
  if (!busca) throw new Error("Módulo de busca ausente.");
  const executor = criarExecutor({ ...ambiente.fontes, modulos: [busca] });
  await executor.executar();
  expect(
    await ambiente.comoAdmin(
      "SELECT status FROM jobs WHERE owner_id = $1 AND entity_id = $2 AND kind = 'busca' ORDER BY id",
      [a.titular, documentId],
    ),
  ).toEqual([{ status: "done" }, { status: "done" }]);
  const entradas = () =>
    ambiente.comoAdmin<{ owner_id: string }>(
      "SELECT owner_id FROM search_entries WHERE entity_type = 'arquivo' AND entity_id = $1 ORDER BY owner_id",
      [documentId],
    );
  expect(await entradas()).toEqual([{ owner_id: b.titular }]);
  await executor.executar();
  expect(await entradas()).toEqual([{ owner_id: b.titular }]);
  const reunioes = MODULOS.find(({ id }) => id === "reunioes");
  if (!reunioes) throw new Error("Módulo de reuniões ausente.");
  await criarExecutor({ ...ambiente.fontes, modulos: [reunioes] }).executar();
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, documentId],
    ),
  ).toEqual([]);
  expect(await entradas()).toEqual([{ owner_id: b.titular }]);
  expect(await buscarTrecho()).not.toContain(documentId);
  expect(
    await ambiente.comoAdmin(
      "SELECT status FROM jobs WHERE owner_id=$1 AND entity_id=$2 AND kind='reunioes' AND entity_type='itemDoDrive' ORDER BY id",
      [a.titular, documentId],
    ),
  ).toEqual([{ status: "done" }, { status: "done" }]);
  const reenvio = await publicar(dados, chave);
  expect(reenvio.status).toBe(410);
  expect(await reenvio.json()).toMatchObject({ code: "reuniao_retirada" });
  const estado = await enviar("GET", caminho(dados.publicationId), tokenA);
  expect(await estado.json()).toEqual({
    publicationId: dados.publicationId,
    sessionId: dados.sessionId,
    status: "revoked",
  });
  // Apagar pelo Drive marca a reunião como a retirada pelo Timbro.
  const nova = await enviar("PUT", caminho(ambiente.novoId()), tokenA, manual(dados.sessionId));
  expect(nova.status).toBe(410);
  expect(await nova.json()).toMatchObject({ code: "reuniao_retirada" });
  expect(await marcador(dados.sessionId)).toHaveLength(1);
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

/** Autoriza outra publicação da mesma sessão, para uma revisão. */
async function prepararRevisao(
  anterior: typeof exemplo,
  revision: number,
  { token = tokenA, takeOver }: { token?: string; takeOver?: boolean } = {},
) {
  const dados = { ...anterior, publicationId: ambiente.novoId(), revision };
  const resposta = await enviar("PUT", caminho(dados.publicationId), token, {
    ...manual(dados.sessionId),
    revision,
    ...(takeOver !== undefined && { takeOver }),
  });
  return { dados, status: resposta.status, corpo: await resposta.json() };
}

/** A primeira revisão recebida, com o documento que ela criou. */
async function publicada(token = tokenA) {
  const dados = await prepararTranscricao(token);
  const chave = ambiente.novoId();
  const resposta = await publicar(dados, chave, token);
  expect(resposta.status).toBe(200);
  const recibo = await resposta.json();
  return { dados, chave, recibo, documento: recibo.documentId as string };
}

const textoGuardado = async (documento: string) =>
  (
    await ambiente.comoAdmin(
      "SELECT content, version FROM drive_transcripts WHERE owner_id = $1 AND id = $2",
      [a.titular, documento],
    )
  )[0];

it("a busca sinaliza a revisão preparada e a revisão nova elimina o índice anterior", async () => {
  const primeira = await publicada();
  const modulo = MODULOS.find(({ id }) => id === "reunioes");
  if (!modulo) throw new Error("Módulo ausente.");
  await criarExecutor({ ...ambiente.fontes, modulos: [modulo] }).executar();
  expect(
    await (await enviar("GET", caminho(primeira.dados.publicationId), tokenA)).json(),
  ).toMatchObject({ status: "searchable" });
  expect(
    (
      await ambiente.comoAdmin(
        "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
        [a.titular, primeira.documento],
      )
    ).length,
  ).toBeGreaterThan(0);
  const revisao = await prepararRevisao(primeira.dados, 2);
  expect((await publicar(revisao.dados)).status).toBe(200);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, primeira.documento],
    ),
  ).toEqual([]);
  expect(
    await (await enviar("GET", caminho(revisao.dados.publicationId), tokenA)).json(),
  ).toMatchObject({ status: "received" });
});

it("a revisão 2 substitui a 1 no mesmo documento, com o número à vista", async () => {
  const primeira = await publicada();
  await ambiente.comoAdmin(
    "INSERT INTO meeting_summary_state (owner_id,id,source_revision,status,changed_at) VALUES ($1,$2,1,'pronto',now())",
    [a.titular, primeira.documento],
  );
  await ambiente.comoAdmin(
    "INSERT INTO meeting_derivatives (owner_id,id,transcript_id,source_revision,kind,content,created_at) VALUES ($1,$2,$3,1,'resumo',$4::jsonb,now())",
    [a.titular, ambiente.novoId(), primeira.documento, JSON.stringify({ texto: "Sintético" })],
  );
  const revisao = await prepararRevisao(primeira.dados, 2);
  expect(revisao.status).toBe(200);
  const corrigida = {
    ...revisao.dados,
    speakers: [
      { id: "s1", label: "Participante 1", labelStatus: "confirmed" },
      { id: "s2", label: "Pessoa sintética", labelStatus: "suggested" },
    ],
  };
  const resposta = await publicar(corrigida);
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toEqual({
    sessionId: primeira.dados.sessionId,
    publicationId: corrigida.publicationId,
    documentId: primeira.documento,
    revision: 2,
    status: "received",
  });
  expect(await textoGuardado(primeira.documento)).toEqual({ content: corrigida, version: 2 });
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_derivatives WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, primeira.documento],
    ),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin(
      "SELECT status,source_revision FROM meeting_summary_state WHERE owner_id=$1 AND id=$2",
      [a.titular, primeira.documento],
    ),
  ).toEqual([{ status: "desatualizado", source_revision: 2 }]);
  const cabecalho = await a.consulta("detalheDaTranscricao", { id: primeira.documento });
  // Nome confirmado e nome sugerido mantêm a diferença.
  expect(cabecalho.corpo.data).toMatchObject({ revision: 2, speakers: corrigida.speakers });
  expect(
    await ambiente.comoAdmin("SELECT status FROM jobs WHERE owner_id = $1 AND entity_id = $2", [
      a.titular,
      primeira.documento,
    ]),
  ).toEqual([{ status: "pending" }]);
});

it("a revisão atrasada não altera nada, e a recusa diz a atual só ao titular", async () => {
  const primeira = await publicada();
  // Autorizada para a revisão 2, com o texto preso na fila: a autorização não reserva a revisão.
  const presa = await prepararRevisao(primeira.dados, 2);
  const nova = await prepararRevisao(primeira.dados, 2);
  expect((await publicar({ ...nova.dados, title: "Revisão dois" })).status).toBe(200);

  const mesmaChave = await publicar(primeira.dados, primeira.chave);
  expect(mesmaChave.status).toBe(200);
  expect(await mesmaChave.json()).toEqual(primeira.recibo);

  for (const atrasada of [primeira.dados, presa.dados]) {
    const resposta = await publicar(atrasada);
    expect(resposta.status).toBe(409);
    expect(await resposta.json()).toEqual({
      code: "revisao_antiga",
      currentRevision: 2,
      requestId: expect.any(String),
    });
  }
  expect(await prepararRevisao(primeira.dados, 2)).toMatchObject({
    status: 409,
    corpo: { code: "revisao_antiga", currentRevision: 2 },
  });
  expect(await textoGuardado(primeira.documento)).toMatchObject({
    content: { title: "Revisão dois" },
    version: 2,
  });
  // A mesma sessão noutra conta começa do zero: nada desta aparece.
  const alheia = await prepararRevisao(primeira.dados, 1, { token: tokenB });
  expect(alheia.status).toBe(200);
  expect(alheia.corpo).not.toHaveProperty("currentRevision");
});

it("não salta revisão nem reaproveita a autorização com outros campos", async () => {
  const primeira = await publicada();
  expect(await prepararRevisao(primeira.dados, 3)).toMatchObject({
    status: 409,
    corpo: { code: "revisao_indisponivel" },
  });
  const segunda = await prepararRevisao(primeira.dados, 2);
  for (const outra of [{ revision: 3 }, { revision: 2, takeOver: true }]) {
    const resposta = await enviar("PUT", caminho(segunda.dados.publicationId), tokenA, {
      ...manual(segunda.dados.sessionId),
      ...outra,
    });
    expect(await resposta.json()).toMatchObject({ code: "autorizacao_diferente" });
  }
  // O texto tem de ser o da revisão autorizada.
  const trocado = await publicar({ ...segunda.dados, revision: 3 });
  expect(await trocado.json()).toMatchObject({ code: "revisao_indisponivel" });
});

it("um emissor por reunião: a troca só vale confirmada e depois do recebimento", async () => {
  const primeira = await publicada();
  const outro = tokenAOutro;
  expect(await prepararRevisao(primeira.dados, 2, { token: outro })).toMatchObject({
    status: 409,
    corpo: { code: "outro_emissor" },
  });
  // A revisão é conferida antes do emissor, mesmo com a troca confirmada.
  expect(await prepararRevisao(primeira.dados, 1, { token: outro, takeOver: true })).toMatchObject({
    status: 409,
    corpo: { code: "revisao_antiga" },
  });

  const assumida = await prepararRevisao(primeira.dados, 2, { token: outro, takeOver: true });
  expect(assumida.status).toBe(200);
  // Enquanto o texto não chega, o emissor continua o mesmo.
  expect((await prepararRevisao(primeira.dados, 2)).status).toBe(200);
  const recibo = await publicar(assumida.dados, ambiente.novoId(), outro);
  expect(await recibo.json()).toMatchObject({ documentId: primeira.documento, revision: 2 });
  expect(await prepararRevisao(primeira.dados, 3)).toMatchObject({
    status: 409,
    corpo: { code: "outro_emissor" },
  });
});

it("republicar apaga o resumo gerado na mesma transação da revisão", async () => {
  const primeira = await publicada();
  const simulador = criarIaSimulada();
  const resumo = criarResumoComIa({
    banco: ambiente.banco,
    conta: CONTA,
    aceitesExigidos: {},
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    configuracao: {
      fornecedor: "Simulador",
      retencao: "Nenhuma",
      politica: "teste-revisao",
      tetoEmCentavos: 10,
      provedor: simulador,
    },
  });
  const modulos = [CONTA, criarReunioesNoServidor(resumo.prever), resumo.modulo];
  const fontes = { ...ambiente.fontes, modulos };
  const apiDaConta = criarApi(fontes);
  const executor = criarExecutor(fontes);
  const comando = async (nome: string, dados: Record<string, unknown>) => {
    const resposta = await apiDaConta.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(a.envelope(nome, dados)),
      }),
    );
    expect(resposta.status).toBe(200);
    return resposta.json();
  };
  const consultar = async () => {
    const resposta = await apiDaConta.tratar(
      new Request(
        `${ORIGEM}/api/v1/consultas/resumoDaReuniao?id=${primeira.documento}&estimate=1`,
        {
          headers: a.cabecalhos,
        },
      ),
    );
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data;
  };
  const autorizada = await comando("autorizarFonteDaIa", {
    changes: { source: { next: { module: "arquivos" } }, policy: { next: "teste-revisao" } },
  });
  expect(autorizada.receipt.result).toBe("applied");
  const previsao = await consultar();
  expect(previsao).toMatchObject({ revision: 1, status: "vazio", availability: "disponivel" });
  const solicitada = await comando("gerarResumoDaReuniao", {
    entity_id: primeira.documento,
    changes: {
      revision: { next: previsao.revision },
      summary_version: { next: previsao.version },
      estimated_cents: { next: previsao.estimated_cents },
    },
  });
  expect(solicitada.receipt.result).toBe("applied");
  await executor.executar();
  expect(simulador.chamadas).toHaveLength(1);
  const anterior = await consultar();
  expect(anterior).toMatchObject({ status: "pronto", revision: 1 });
  expect(anterior.points).not.toHaveLength(0);
  const derivados = () =>
    ambiente.comoAdmin<{ content: unknown; source_revision: number }>(
      "SELECT content, source_revision FROM meeting_derivatives WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, primeira.documento],
    );
  const antes = await derivados();
  expect(antes).toHaveLength(1);
  expect(antes[0]?.source_revision).toBe(1);

  const segunda = await prepararRevisao(primeira.dados, 2);
  expect(segunda.status).toBe(200);
  const corrigida = { ...segunda.dados, title: "Correção sintética" };
  await ambiente.comoAdmin(
    "CREATE FUNCTION public.falhar_descarte_de_resumo() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha sintética'; END $$",
  );
  try {
    await ambiente.comoAdmin(
      "CREATE TRIGGER falhar_descarte_de_resumo BEFORE DELETE ON public.meeting_derivatives FOR EACH ROW EXECUTE FUNCTION public.falhar_descarte_de_resumo()",
    );
    expect((await publicar(corrigida)).status).toBe(503);
    expect(await textoGuardado(primeira.documento)).toEqual({
      content: primeira.dados,
      version: 1,
    });
    expect(await derivados()).toEqual(antes);
    expect(await consultar()).toMatchObject({
      revision: 1,
      status: "pronto",
      points: anterior.points,
    });
  } finally {
    await ambiente.comoAdmin(
      "DROP TRIGGER IF EXISTS falhar_descarte_de_resumo ON public.meeting_derivatives",
    );
    await ambiente.comoAdmin("DROP FUNCTION IF EXISTS public.falhar_descarte_de_resumo()");
  }
  expect((await publicar(corrigida)).status).toBe(200);
  expect(await textoGuardado(primeira.documento)).toEqual({ content: corrigida, version: 2 });
  expect(await derivados()).toEqual([]);
  expect(await consultar()).toMatchObject({ revision: 2, status: "desatualizado", points: [] });
});

it("reunião retirada do Drive não volta por uma revisão nova", async () => {
  const primeira = await publicada();
  for (const [comando, versao] of [
    ["excluirItemDoDrive", 1],
    ["esvaziarLixeiraDoDrive", 2],
  ] as const) {
    const retirada = await a.comando(comando, {
      entity_id: primeira.documento,
      observed_version: versao,
    });
    expect(retirada.corpo.receipt.result).toBe("applied");
  }
  expect(await prepararRevisao(primeira.dados, 2)).toMatchObject({
    status: 410,
    corpo: { code: "reuniao_retirada" },
  });
});

const retirar = (publicacao: string, token = tokenA) =>
  enviar("DELETE", caminho(publicacao), token);

const marcador = (sessao: string) =>
  ambiente.comoAdmin(
    "SELECT recorded_at FROM meeting_withdrawals WHERE owner_id = $1 AND session_id = $2",
    [a.titular, sessao],
  );

const trabalhosDaReuniao = (modulo: ReturnType<typeof criarReunioesNoServidor>) =>
  criarExecutor({ ...ambiente.fontes, modulos: [modulo] }).executar();

const autorizar = (dados: typeof exemplo, extra: Record<string, unknown> = {}, token = tokenA) =>
  enviar("PUT", caminho(dados.publicationId), token, { ...manual(dados.sessionId), ...extra });

/** Uma reunião com texto que só ela tem, para procurar depois de retirada. */
async function reuniaoMarcada() {
  const trecho = `frase-sintetica-${ambiente.novoId()}`;
  const dados = {
    ...exemplo,
    sessionId: ambiente.novoId(),
    publicationId: ambiente.novoId(),
    title: `Reunião ${trecho}`,
    utterances: exemplo.utterances.map((fala) => ({ ...fala, text: `${fala.text} ${trecho}` })),
  };
  expect((await autorizar(dados)).status).toBe(200);
  const resposta = await publicar(dados);
  expect(resposta.status).toBe(200);
  const { documentId } = await resposta.json();
  return { dados, documento: documentId as string, trecho };
}

/** Procura o trecho em todas as tabelas: módulo novo que guardar pedaço da reunião aparece aqui. */
async function tabelasCom(trecho: string) {
  const tabelas = await ambiente.comoAdmin(
    `SELECT format('%I.%I', n.nspname, c.relname) AS nome FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      ORDER BY 1`,
  );
  const com: string[] = [];
  for (const { nome } of tabelas as { nome: string }[]) {
    const [linha] = await ambiente.comoAdmin(
      `SELECT count(*)::int AS total FROM ${nome} AS inteira WHERE position($1 in inteira::text) > 0`,
      [trecho],
    );
    if ((linha as { total: number }).total) com.push(nome);
  }
  return com;
}

it("retirar pelo Timbro apaga o texto na hora e tira a reunião do Drive", async () => {
  const { dados, documento, trecho } = await reuniaoMarcada();
  await trabalhosDaReuniao(criarReunioesNoServidor());
  expect(
    (
      await ambiente.comoAdmin(
        "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
        [a.titular, documento],
      )
    ).length,
  ).toBeGreaterThan(0);
  expect(await tabelasCom(trecho)).toEqual(
    expect.arrayContaining(["public.drive_entries", "public.drive_transcripts"]),
  );

  const esperado = {
    publicationId: dados.publicationId,
    sessionId: dados.sessionId,
    status: "revoked",
  };
  for (const _tentativa of [1, 2]) {
    const resposta = await retirar(dados.publicationId);
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual(esperado);
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
        [a.titular, documento],
      ),
    ).toEqual([]);
  }
  expect(await (await enviar("GET", caminho(dados.publicationId), tokenA)).json()).toEqual(
    esperado,
  );
  const drive = await a.consulta("drive");
  expect(drive.corpo.data.items.map(({ id }: { id: string }) => id)).not.toContain(documento);

  // Antes mesmo do trabalho, nada do texto ou do índice sobra.
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
      [a.titular, documento],
    ),
  ).toEqual([]);
  expect(await tabelasCom(trecho)).toEqual([]);
  await trabalhosDaReuniao(criarReunioesNoServidor());
  expect(await tabelasCom(trecho)).toEqual([]);
});

it("o histórico da regra não guarda texto: retirada a reunião, só a tarefa dele fica", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, "timbro-regra");
  const trecho = `frase-sintetica-${ambiente.novoId()}`;
  const [conexao, calendario, regra] = [ambiente.novoId(), ambiente.novoId(), ambiente.novoId()];
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at,
       changed_channel)
     VALUES ($1, $2, 'google', 'conta-sintetica', 'Conta sintética', now(), now(), 'web')`,
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id, connection_id, permission) VALUES ($1, $2, 'consultar_eventos')",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, changed_at,
       changed_channel)
     VALUES ($1, $2, $3, 'trabalho-sintetico', 'Trabalho', now(), 'web')`,
    [pessoa.titular, calendario, conexao],
  );
  const ia = criarResumoComIa({
    banco: ambiente.banco,
    conta: CONTA,
    aceitesExigidos: {},
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    configuracao: {
      fornecedor: "Simulador",
      retencao: "Nenhuma",
      politica: "teste-1",
      tetoEmCentavos: 1000,
      provedor: criarIaSimulada(),
    },
  });
  const base = [
    ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
    criarReunioesNoServidor(ia.prever),
  ];
  const modulos: typeof base = [
    ...base,
    ia.moduloComPerguntas({ modulos: base, ids: ambiente.fontes.ids, seguidores: () => modulos }),
  ];
  const fontes = { ...ambiente.fontes, modulos };
  const comando = async (nome: string, dados: Record<string, unknown>) => {
    const resposta = await criarApi(fontes).tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pessoa.envelope(nome, dados)),
      }),
    );
    expect((await resposta.json()).receipt, nome).toMatchObject({ result: "applied" });
  };
  await comando("autorizarFonteDaIa", {
    entity_id: ambiente.novoId(),
    changes: { source: { next: { module: "arquivos" } }, policy: { next: "teste-1" } },
  });
  await comando("criarRegraPessoal", {
    entity_id: regra,
    changes: {
      model: { next: "reunioes.promessas" },
      scope: { next: JSON.stringify({ calendar_id: calendario, name: "Marina", tasks: "all" }) },
    },
  });

  // Vinte e uma promessas: a última passa do limite e só o histórico fala dela.
  const falante = exemplo.speakers[0] as (typeof exemplo.speakers)[number];
  const dados = {
    ...exemplo,
    sessionId: ambiente.novoId(),
    publicationId: ambiente.novoId(),
    durationMs: 30_000,
    speakers: [{ ...falante, label: "Marina", labelStatus: "confirmed" }],
    utterances: Array.from({ length: 21 }, (_, i) => ({
      ...(exemplo.utterances[0] as (typeof exemplo.utterances)[number]),
      id: ambiente.novoId() as string,
      speakerId: falante.id,
      startMs: i * 1000,
      endMs: i * 1000 + 500,
      text: i === 20 ? `Envio ${trecho} amanhã` : `Envio o documento ${i + 1} amanhã`,
    })),
  };
  expect((await autorizar(dados, {}, token)).status).toBe(200);
  const publicada = await publicar(dados, ambiente.novoId(), token);
  expect(publicada.status).toBe(200);
  const documento = (await publicada.json()).documentId as string;
  await ambiente.comoAdmin(
    `INSERT INTO meeting_event_links (owner_id, document_id, calendar_id, occurrence_key,
       occurrence_version, starts_at, ends_at, changed_at, changed_channel)
     VALUES ($1, $2, $3, $4, '1', now(), now(), now(), 'web')`,
    [pessoa.titular, documento, calendario, documento],
  );
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    ia.aoChegarTranscricao(
      { banco, titular: pessoa.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
      documento as Id,
    ),
  );
  const executor = criarExecutor(fontes);
  await executor.executar();
  await executor.executar();
  const itens = await ambiente.comoAdmin(
    "SELECT status FROM personal_rule_items WHERE owner_id=$1 AND rule_id=$2",
    [pessoa.titular, regra],
  );
  expect(itens).toHaveLength(21);
  expect(await tabelasCom(trecho)).toContain("public.meeting_derivatives");

  expect((await retirar(dados.publicationId, token)).status).toBe(200);
  await executor.executar();
  // O item do limite nunca virou tarefa: nada dele sobra em lugar nenhum.
  expect(await tabelasCom(trecho)).toEqual([]);
});

it("uma tentativa antiga, mesmo com autorização nova, recebe recusa definitiva", async () => {
  const primeira = await publicada();
  const chave = ambiente.novoId();
  const emFila = await prepararRevisao(primeira.dados, 2);
  expect((await retirar(primeira.dados.publicationId)).status).toBe(200);

  const recusa = { status: 410, corpo: { code: "reuniao_retirada" } };
  for (const resposta of [
    await publicar(emFila.dados, chave),
    await publicar(primeira.dados, ambiente.novoId()),
    await autorizar(emFila.dados, { revision: 2 }),
  ]) {
    expect({ status: resposta.status, corpo: await resposta.json() }).toMatchObject(recusa);
  }
  // Publicação nova, da mesma instalação ou de outro Mac, também não.
  for (const token of [tokenA, tokenAOutro]) {
    expect(await prepararRevisao(primeira.dados, 1, { token })).toMatchObject(recusa);
    expect(await prepararRevisao(primeira.dados, 3, { token, takeOver: true })).toMatchObject(
      recusa,
    );
  }
});

it("retirar durante o envio termina sem documento", async () => {
  const antes = await prepararTranscricao();
  expect((await retirar(antes.publicationId)).status).toBe(200);
  expect((await publicar(antes)).status).toBe(410);

  const junto = await prepararTranscricao();
  const [entrega, retirada] = await Promise.all([publicar(junto), retirar(junto.publicationId)]);
  expect([200, 410]).toContain(entrega.status);
  expect(retirada.status).toBe(200);
  for (const dados of [antes, junto]) {
    expect(
      await ambiente.comoAdmin(
        `SELECT t.id FROM meeting_publications p JOIN drive_transcripts t
           ON t.owner_id = p.owner_id AND t.id = p.document_id
          WHERE p.owner_id = $1 AND p.session_id = $2`,
        [a.titular, dados.sessionId],
      ),
    ).toEqual([]);
  }
});

it("só enviar de novo traz a reunião de volta, como outra publicação", async () => {
  const primeira = await publicada();
  expect((await retirar(primeira.dados.publicationId)).status).toBe(200);

  const nova = { ...primeira.dados, publicationId: ambiente.novoId() };
  expect((await autorizar(nova, { afterWithdrawal: true })).status).toBe(200);
  // A autorização repetida precisa dizer a mesma coisa.
  expect((await autorizar(nova)).status).toBe(409);
  const entregue = await publicar(nova);
  expect(entregue.status).toBe(200);
  const recibo = await entregue.json();
  expect(recibo).toMatchObject({ status: "received", revision: 1 });
  expect(recibo.documentId).not.toBe(primeira.documento);
  const antiga = await enviar("GET", caminho(primeira.dados.publicationId), tokenA);
  expect(await antiga.json()).toMatchObject({ status: "revoked" });
  // Retirar de novo a publicação antiga não alcança a nova.
  expect((await retirar(primeira.dados.publicationId)).status).toBe(200);
  const atual = await enviar("GET", caminho(nova.publicationId), tokenA);
  expect(await atual.json()).toMatchObject({ status: "received" });

  // A correção seguinte também leva o campo: sem ele, é uma entrega antiga.
  const correcao = { ...nova, publicationId: ambiente.novoId(), revision: 2 };
  expect((await autorizar(correcao, { revision: 2 })).status).toBe(410);
  expect((await autorizar(correcao, { revision: 2, afterWithdrawal: true })).status).toBe(200);
  expect(await (await publicar(correcao)).json()).toMatchObject({
    documentId: recibo.documentId,
    revision: 2,
  });

  // Retirada outra vez, a autorização anterior a ela não passa nem com o campo.
  const pendente = { ...nova, publicationId: ambiente.novoId(), revision: 3 };
  expect((await autorizar(pendente, { revision: 3, afterWithdrawal: true })).status).toBe(200);
  expect((await retirar(nova.publicationId)).status).toBe(200);
  expect((await publicar(pendente)).status).toBe(410);
});

it("retirar exige a capacidade própria, e não alcança a reunião de outra conta", async () => {
  const primeira = await publicada();
  const soPublica = await clienteDa(a, "timbro-so-publica");
  await ambiente.comoAdmin(
    "DELETE FROM identity.client_capability WHERE client_id = $1 AND capability = 'transcricoes.retirar'",
    ["timbro-so-publica"],
  );
  expect((await retirar(primeira.dados.publicationId, soPublica)).status).toBe(403);
  expect((await retirar(primeira.dados.publicationId, tokenB)).status).toBe(404);
  expect(await marcador(primeira.dados.sessionId)).toEqual([]);
});

it("o resumo e as sugestões saem junto com a reunião, e a tarefa aceita fica", async () => {
  const { dados, documento, trecho } = await reuniaoMarcada();
  await ambiente.comoAdmin(
    `INSERT INTO meeting_derivatives
       (owner_id, id, transcript_id, source_revision, kind, content, created_at)
     VALUES ($1, $2, $3, 1, 'resumo', $4::jsonb, now())`,
    [a.titular, ambiente.novoId(), documento, JSON.stringify({ pontos: [trecho] })],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_summary_state (owner_id, id, source_revision, status, changed_at)
     VALUES ($1, $2, 1, 'pronto', now())`,
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_derivatives
       (owner_id, id, transcript_id, source_revision, kind, content, created_at)
     VALUES ($1, $2, $3, 1, 'sugestoes', $4::jsonb, now())`,
    [a.titular, ambiente.novoId(), documento, JSON.stringify({ itens: [{ trecho }] })],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_suggestion_state (owner_id, id, source_revision, status, changed_at)
     VALUES ($1, $2, 1, 'pronto', now())`,
    [a.titular, documento],
  );
  // A sugestão aceita: a decisão e a tarefa têm o mesmo identificador.
  const tarefa = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO meeting_suggestion_decisions (owner_id, id, version, transcript_id, utterance_id,
       utterance_print, ordinal, status, source_revision, task_version, changed_at, changed_channel)
     VALUES ($1, $2, 1, $3, 'fala-sintetica', repeat('a', 64), 0, 'aceita', 1, 1, now(), 'web')`,
    [a.titular, tarefa, documento],
  );
  const criada = await a.comando("criarTarefa", {
    entity_id: tarefa,
    changes: {
      title: { next: "Tarefa aceita da reunião sintética" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  expect(await tabelasCom(trecho)).toContain("public.meeting_derivatives");

  expect((await retirar(dados.publicationId)).status).toBe(200);
  expect(await tabelasCom(trecho)).toEqual([]);
  for (const [tabela, coluna] of [
    ["meeting_summary_state", "id"],
    ["meeting_suggestion_state", "id"],
    ["meeting_suggestion_decisions", "transcript_id"],
  ])
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1 AND ${coluna} = $2`, [
        a.titular,
        documento,
      ]),
    ).toEqual([]);
  expect(
    await ambiente.comoAdmin("SELECT title FROM tasks WHERE owner_id = $1 AND id = $2", [
      a.titular,
      tarefa,
    ]),
  ).toEqual([{ title: "Tarefa aceita da reunião sintética" }]);
});

it("o marcador é anotado fora do banco, e o registro fora do ar volta a ser tentado", async () => {
  const primeira = await publicada();
  const anotadas: Parameters<RegistroDeRetiradas["registrar"]>[0][] = [];
  let fora = true;
  const modulo = criarReunioesNoServidor(undefined, undefined, undefined, {
    registro: {
      async registrar(exclusao) {
        if (fora) throw new Error("Registro sintético fora do ar.");
        anotadas.push(exclusao);
      },
    },
  });
  expect((await retirar(primeira.dados.publicationId)).status).toBe(200);
  await trabalhosDaReuniao(modulo);
  expect(await marcador(primeira.dados.sessionId)).toEqual([{ recorded_at: null }]);

  fora = false;
  ambiente.relogio.avancar(61 * 60 * 1000);
  await trabalhosDaReuniao(modulo);
  expect(anotadas).toContainEqual({
    kind: "meeting",
    owner_id: a.titular,
    session_id: primeira.dados.sessionId,
    document_id: primeira.documento,
  });
  expect((await marcador(primeira.dados.sessionId))[0]?.recorded_at).not.toBeNull();
  ambiente.relogio.avancar(-61 * 60 * 1000);
});

it("a marca deixada sem trabalho, como a da migração, é anotada pela limpeza", async () => {
  const sessao = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at) VALUES ($1, $2, now())",
    [a.titular, sessao],
  );
  const anotadas: Parameters<RegistroDeRetiradas["registrar"]>[0][] = [];
  const modulo = criarReunioesNoServidor(undefined, undefined, undefined, {
    registro: {
      async registrar(exclusao) {
        anotadas.push(exclusao);
      },
    },
  });
  const agora = ambiente.relogio.agora();
  const limpar = () =>
    ambiente.banco.comoPessoa(a.titular, async (banco) =>
      modulo.excluidos?.apagarAnteriores({
        banco,
        titular: a.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora,
      }),
    );
  // Repetir a limpeza não duplica o trabalho.
  await limpar();
  await limpar();
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM jobs WHERE owner_id = $1 AND entity_id = $2", [
      a.titular,
      sessao,
    ]),
  ).toHaveLength(1);

  await trabalhosDaReuniao(modulo);
  expect(anotadas).toContainEqual(
    expect.objectContaining({ kind: "meeting", owner_id: a.titular, session_id: sessao }),
  );
  expect((await marcador(sessao))[0]?.recorded_at).not.toBeNull();
});

it("transcrição de conta nova conta nos bytes e gravações, mas o reenvio não cobra outra vez", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, `cota-${ambiente.novoId()}`);
  await ambiente.comoAdmin(
    "UPDATE accounts SET created_at = clock_timestamp() WHERE owner_id = $1",
    [pessoa.titular],
  );
  const cotas = {
    dias: 7,
    gravacoesPorDia: 1,
    arquivosBytes: 1,
    outrasGravacoes: gravacoesDeTranscricao,
    outrosBytes: bytesDeTranscricao,
  };
  const anterior = api;
  api = criarApiDoTimbro({ ...ambiente.fontes, cotasDeContaNova: () => cotas });
  try {
    const dados = await prepararTranscricao(token);
    const chave = ambiente.novoId();
    const semEspaco = await publicar(dados, chave, token);
    expect(semEspaco.status).toBe(429);
    expect(semEspaco.headers.get("retry-after")).toBe("60");
    cotas.arquivosBytes = Buffer.byteLength(JSON.stringify(dados), "utf8") + 1024;
    expect((await publicar(dados, chave, token)).status).toBe(200);
    expect((await publicar(dados, chave, token)).status).toBe(200);
    const outra = await prepararTranscricao(token);
    expect((await publicar(outra, ambiente.novoId(), token)).status).toBe(429);
    const apiGeral = criarApi({ ...ambiente.fontes, cotasDeContaNova: () => cotas });
    const resposta = await apiGeral.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(
          pessoa.envelope("criarTarefa", {
            changes: {
              title: { next: "Sintética" },
              description: { next: "" },
              due_on: { next: null },
            },
          }),
        ),
      }),
    );
    expect(resposta.status).toBe(429);
  } finally {
    api = anterior;
  }
});

it("revisão na conta nova substitui os bytes antigos e conta como nova gravação", async () => {
  const pessoa = await ambiente.pessoa();
  const token = await clienteDa(pessoa, `revisao-cota-${ambiente.novoId()}`);
  await ambiente.comoAdmin(
    "UPDATE accounts SET created_at = clock_timestamp() WHERE owner_id = $1",
    [pessoa.titular],
  );
  const cotas = {
    dias: 7,
    gravacoesPorDia: 2,
    arquivosBytes: 1000000,
    outrasGravacoes: gravacoesDeTranscricao,
    outrosBytes: bytesDeTranscricao,
  };
  const anterior = api;
  api = criarApiDoTimbro({ ...ambiente.fontes, cotasDeContaNova: () => cotas });
  try {
    const dados = await prepararTranscricao(token);
    const primeira = await publicar(dados, ambiente.novoId(), token);
    expect(primeira.status).toBe(200);
    const recibo = await primeira.json();
    const [guardada] = await ambiente.comoAdmin<{ stored_size: number }>(
      "SELECT stored_size FROM drive_transcripts WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, recibo.documentId],
    );
    if (!guardada) throw new Error("Transcrição sintética ausente.");
    const revisao = await prepararRevisao(dados, 2, { token });
    expect(revisao.status).toBe(200);
    const bytesNovos = Buffer.byteLength(JSON.stringify(revisao.dados), "utf8");
    cotas.arquivosBytes = Math.max(guardada.stored_size, bytesNovos) + 32;
    expect(guardada.stored_size + bytesNovos).toBeGreaterThan(cotas.arquivosBytes);
    const chave = ambiente.novoId();
    const atualizada = await publicar(revisao.dados, chave, token);
    expect(atualizada.status).toBe(200);
    expect((await atualizada.json()).documentId).toBe(recibo.documentId);
    expect((await publicar(revisao.dados, chave, token)).status).toBe(200);
    const terceira = await prepararRevisao(revisao.dados, 3, { token });
    expect(terceira.status).toBe(200);
    const limitada = await publicar(terceira.dados, ambiente.novoId(), token);
    expect(limitada.status).toBe(429);
    expect(limitada.headers.get("retry-after")).toBe("60");
  } finally {
    api = anterior;
  }
});
