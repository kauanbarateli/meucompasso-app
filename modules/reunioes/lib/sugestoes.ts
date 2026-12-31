/**
 * Tarefas sugeridas a partir de uma reunião. A sugestão só vira tarefa com o clique da pessoa,
 * ou com a regra que ela mesma criar. O texto da transcrição é dado: nada nele é obedecido.
 */
import { createHash } from "node:crypto";
import {
  cabecalhoDaTranscricao,
  lerTranscricaoInteira,
  type TranscricaoLida,
} from "@app/arquivos/servidor";
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import {
  agendar,
  anotarNoDiario,
  type Canal,
  type ComandoComImpedimento,
  type ComandoJunto,
  type Contexto,
  type Entidade,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import {
  criarTarefaDeRegra,
  lerResumosDeTarefas,
  lerTitulosDeTarefas,
  retirarTarefaDeRegra,
  type SeguidoresDeTarefas,
} from "@app/tarefas/servidor";
import { sql } from "kysely";
import { z } from "zod";
import { aceiteDaSugestao, recusaDaSugestao, tarefaDaFala } from "../contrato.ts";
import {
  casarSugestoes,
  type DecisaoDaSugestao,
  lerSugestoes,
  prazoDito,
  situacaoDaDecisao,
} from "../dominio.ts";
import type { PreverResumo, PrevisaoDoResumo } from "./resumo.ts";

export const TRABALHO_DAS_SUGESTOES = "tarefas_reuniao";
/** A mesma procura, pedida por uma regra pessoal: só é enviada enquanto a regra quiser. */
export const TRABALHO_DA_PROCURA_POR_REGRA = "tarefas_regra";
const TAMANHO_DO_TRECHO = 500;

/** A sugestão como foi proposta. Vai para os derivados e some com a revisão ou com a origem. */
interface Guardada {
  tarefa: string;
  titulo: string;
  prazo: string | null;
  hora: string | null;
  fala: string;
  marca: string;
  ordem: number;
  marcaTitulo?: string | null | undefined;
  falante: Falante;
  trecho: string;
}

interface Falante {
  rotulo: string;
  situacao: "provisional" | "suggested" | "confirmed";
}

interface Decisao extends DecisaoDaSugestao {
  version: number;
  transcricao: string;
  versaoDaTarefa: number | null;
  alteradaEm: Date;
  canal: Canal;
}

/** O mesmo texto dito dá a mesma marca, mesmo que a revisão renumere as falas. */
const marcaDe = (texto: string) =>
  createHash("sha256")
    .update(texto.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase())
    .digest("hex");

/** O identificador é o da tarefa que a sugestão vira: regra e clique não criam duas. */
function idDaSugestao(transcricao: string, marca: string, ordem: number): Id {
  const bytes = createHash("sha256").update(`sugestao:${transcricao}:${marca}:${ordem}`).digest();
  bytes[6] = ((bytes[6] ?? 0) & 15) | 128;
  bytes[8] = ((bytes[8] ?? 0) & 63) | 128;
  const hex = bytes.toString("hex").slice(0, 32);
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}

function falanteDe(transcricao: TranscricaoLida, falante: string): Falante {
  const achado = transcricao.speakers.find((item) => item.id === falante);
  return achado
    ? { rotulo: achado.label, situacao: achado.labelStatus }
    : { rotulo: "Falante não identificado", situacao: "provisional" };
}

const transcricaoDe = ({ banco, titular }: Contexto, id: string) =>
  lerTranscricaoInteira(banco, titular, id);

const colunasDaDecisao = sql.raw(`id AS tarefa, version, transcript_id AS transcricao,
  utterance_id AS fala, utterance_print AS marca, title_print AS "marcaTitulo", ordinal AS ordem, status AS situacao,
  source_revision AS revisao, task_version AS "versaoDaTarefa", changed_at AS "alteradaEm",
  changed_channel AS canal`);

async function decisaoDe(contexto: Contexto, id: string) {
  const { rows } = await sql<Decisao>`SELECT ${colunasDaDecisao} FROM meeting_suggestion_decisions
    WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
  return rows[0] ?? null;
}

async function decisoesDa(contexto: Contexto, transcricao: string) {
  const { rows } = await sql<Decisao>`SELECT ${colunasDaDecisao} FROM meeting_suggestion_decisions
    WHERE owner_id = ${contexto.titular} AND transcript_id = ${transcricao}
    ORDER BY changed_at, id`.execute(contexto.banco);
  return rows;
}

/** O título de cada sugestão que ainda está guardada, de reunião fora da lixeira. */
export async function titulosDasSugestoes(contexto: Contexto, ids: readonly Id[]) {
  if (!ids.length) return new Map<Id, string>();
  const { rows } = await sql<{ transcricao: string; tarefa: string; titulo: string }>`
    SELECT d.transcript_id AS transcricao, i.item ->> 'tarefa' AS tarefa,
      i.item ->> 'titulo' AS titulo
    FROM meeting_derivatives d, jsonb_array_elements(d.content -> 'itens') AS i(item)
    WHERE d.owner_id = ${contexto.titular} AND d.kind = 'sugestoes'
      AND i.item ->> 'tarefa' = ANY(${[...ids]}::text[])`.execute(contexto.banco);
  const ativas = new Set<string>();
  for (const id of new Set(rows.map(({ transcricao }) => transcricao)))
    if (await cabecalhoDaTranscricao(contexto.banco, contexto.titular, id)) ativas.add(id);
  return new Map(
    rows
      .filter(({ transcricao }) => ativas.has(transcricao))
      .map(({ tarefa, titulo }) => [identificador(tarefa), titulo]),
  );
}

/** A proposta guardada de um identificador, com a transcrição e a revisão de onde saiu. */
async function propostaDe(contexto: Contexto, id: string) {
  const { rows } = await sql<{ transcricao: string; revisao: number; item: Guardada }>`
    SELECT d.transcript_id AS transcricao, d.source_revision AS revisao, i.item
    FROM meeting_derivatives d, jsonb_array_elements(d.content -> 'itens') AS i(item)
    WHERE d.owner_id = ${contexto.titular} AND d.kind = 'sugestoes' AND i.item ->> 'tarefa' = ${id}
    LIMIT 1
  `.execute(contexto.banco);
  return rows[0] ?? null;
}

async function propostasDa(contexto: Contexto, transcricao: string, revisao: number) {
  const { rows } = await sql<{ content: { itens: Guardada[] } }>`
    SELECT content FROM meeting_derivatives WHERE owner_id = ${contexto.titular}
      AND transcript_id = ${transcricao} AND kind = 'sugestoes' AND source_revision = ${revisao}
  `.execute(contexto.banco);
  return rows[0]?.content.itens ?? [];
}

/** Identificador e impressão de cada fala enviada: sem texto, dá para saber se mudou. */
type Enviadas = readonly (readonly [string, string])[];

const enviadasDe = (transcricao: TranscricaoLida, falas?: ReadonlySet<string>): Enviadas =>
  transcricao.utterances
    .filter((fala) => !falas || falas.has(fala.id))
    .map((fala) => [fala.id, marcaDe(fala.text)] as const);

/**
 * A revisão que não mexeu no que foi enviado à IA, como a que só troca o nome de um falante,
 * aproveita a análise: as sugestões passam para ela, com os falantes de agora. Só vale quando a
 * revisão nova já está gravada; sem ela para comparar, tudo sai como antes.
 */
export async function aproveitarSugestoes(contexto: Contexto, id: string, revisao: number) {
  const atual = await transcricaoDe(contexto, id);
  if (atual?.revision !== revisao) return false;
  const { rows } = await sql<{
    source_revision: number;
    sent_utterances: Enviadas | null;
    sent_all: boolean;
  }>`SELECT source_revision, sent_utterances, sent_all FROM meeting_suggestion_state
    WHERE owner_id = ${contexto.titular} AND id = ${id} AND status = 'pronto' FOR UPDATE`.execute(
    contexto.banco,
  );
  const estado = rows[0];
  if (!estado?.sent_utterances) return false;
  const marcas = new Map(enviadasDe(atual));
  if (estado.sent_utterances.some(([fala, marca]) => marcas.get(fala) !== marca)) return false;
  if (estado.sent_all && atual.utterances.length !== estado.sent_utterances.length) return false;
  const itens = await propostasDa(contexto, id, estado.source_revision);
  const falas = new Map(atual.utterances.map((fala) => [fala.id, fala]));
  const relidos = itens.map((item) => {
    const fala = falas.get(item.fala);
    return fala ? { ...item, falante: falanteDe(atual, fala.speakerId) } : item;
  });
  const gravadas = await sql`UPDATE meeting_derivatives
    SET content = ${JSON.stringify({ itens: relidos })}::jsonb, source_revision = ${revisao}
    WHERE owner_id = ${contexto.titular} AND transcript_id = ${id} AND kind = 'sugestoes'
      AND source_revision = ${estado.source_revision}
    RETURNING id`.execute(contexto.banco);
  if (!gravadas.rows.length) return false;
  await sql`UPDATE meeting_suggestion_state SET source_revision = ${revisao}
    WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
  return true;
}

/** Chamada pelo trabalho da IA, já sob a trava e com a revisão conferida. */
export async function gravarSugestoes(
  contexto: Contexto,
  pedido: {
    request: Id;
    transcricao: Id;
    revisao: number;
    resposta: string;
    /** As falas que foram enviadas; sem isto, a transcrição inteira. */
    falas?: ReadonlySet<string> | undefined;
  },
) {
  const transcricao = await transcricaoDe(contexto, pedido.transcricao);
  if (!transcricao || transcricao.revision !== pedido.revisao) throw new Error("Revisão alterada.");
  const falas = new Map(transcricao.utterances.map((fala) => [fala.id, fala]));
  const lidas = lerSugestoes(
    pedido.resposta,
    new Map(transcricao.utterances.map((fala) => [fala.id, fala.text])),
  );
  if (!lidas) throw new Error("Resposta inválida.");
  const reuniao = diaCivilDe(
    instante(new Date(transcricao.startedAt).toISOString()),
    contexto.fuso,
  );
  const vistas = new Map<string, number>();
  const propostas = lidas.map((lida) => {
    const fala = falas.get(lida.fala) as TranscricaoLida["utterances"][number];
    const marca = marcaDe(fala.text);
    const ordem = vistas.get(fala.id) ?? 0;
    vistas.set(fala.id, ordem + 1);
    const { prazo, hora } = lida.quando
      ? prazoDito(lida.quando, reuniao)
      : { prazo: null, hora: null };
    return {
      titulo: lida.titulo,
      prazo,
      hora,
      fala: fala.id,
      marca,
      marcaTitulo: marcaDe(lida.titulo),
      ordem,
      falante: falanteDe(transcricao, fala.speakerId),
      trecho: fala.text.slice(0, TAMANHO_DO_TRECHO).toWellFormed(),
    };
  });
  const casadas = casarSugestoes(propostas, await decisoesDa(contexto, pedido.transcricao));
  const itens: Guardada[] = propostas.map((proposta, posicao) => ({
    ...proposta,
    tarefa:
      casadas[posicao] ??
      idDaSugestao(pedido.transcricao, `${proposta.fala}:${proposta.marcaTitulo}`, proposta.ordem),
  }));
  await sql`DELETE FROM meeting_derivatives WHERE owner_id = ${contexto.titular}
    AND transcript_id = ${pedido.transcricao} AND kind = 'sugestoes'`.execute(contexto.banco);
  await sql`INSERT INTO meeting_derivatives
      (owner_id, id, transcript_id, source_revision, kind, content, created_at)
    VALUES (${contexto.titular}, ${pedido.request}, ${pedido.transcricao}, ${pedido.revisao},
      'sugestoes', ${JSON.stringify({ itens })}::jsonb, ${contexto.agora})`.execute(contexto.banco);
  await sql`UPDATE meeting_suggestion_state SET
      sent_utterances = ${JSON.stringify(enviadasDe(transcricao, pedido.falas))}::jsonb,
      sent_all = ${!pedido.falas}
    WHERE owner_id = ${contexto.titular} AND id = ${pedido.transcricao}`.execute(contexto.banco);
}

export async function consultarSugestoes(contexto: Contexto, id: Id, prever?: PreverResumo) {
  const transcricao = await transcricaoDe(contexto, id);
  if (!transcricao) return null;
  const { rows } = await sql<{
    version: number;
    status: string;
    source_revision: number;
    sent_all: boolean;
  }>`
    SELECT version, status, source_revision, sent_all FROM meeting_suggestion_state
    WHERE owner_id = ${contexto.titular} AND id = ${id}
  `.execute(contexto.banco);
  const estado = rows[0];
  const previsao: PrevisaoDoResumo = prever
    ? await prever(contexto, id)
    : { codigo: "indisponivel" };
  const desatualizado = estado && estado.source_revision !== transcricao.revision;
  const decisoes = await decisoesDa(contexto, id);
  const porTarefa = new Map(decisoes.map((decisao) => [decisao.tarefa, decisao]));
  const propostas =
    !desatualizado && estado ? await propostasDa(contexto, id, transcricao.revision) : [];
  const items = propostas.flatMap((proposta) => {
    const decisao = porTarefa.get(proposta.tarefa);
    const situacao = decisao ? situacaoDaDecisao(decisao, transcricao.revision) : "aberta";
    if (situacao !== "aberta" && situacao !== "desfeita") return [];
    const { marca: _marca, marcaTitulo: _marcaTitulo, ordem: _ordem, ...lida } = proposta;
    return [{ ...lida, situacao, version: decisao?.version ?? 1 }];
  });
  const aceitas = decisoes.filter((decisao) => decisao.situacao === "aceita");
  const titulos = await lerTitulosDeTarefas(
    contexto,
    aceitas.map((decisao) => decisao.tarefa as Id),
  );
  const marcas = transcricao.utterances.map((fala) => ({ id: fala.id, marca: marcaDe(fala.text) }));
  return {
    revision: transcricao.revision,
    version: estado?.version ?? null,
    status: desatualizado ? "desatualizado" : (estado?.status ?? "vazio"),
    availability: previsao.codigo,
    estimated_cents: previsao.centavos ?? null,
    /** Falso quando a procura, pedida por uma regra, leu só as falas da própria pessoa. */
    sent_all: estado?.sent_all ?? true,
    items,
    cadastradas: aceitas.map((decisao) => ({
      tarefa: decisao.tarefa,
      titulo: titulos.get(decisao.tarefa as Id) ?? null,
      ...ondeEsta(marcas, decisao),
    })),
  };
}

/** Onde a fala de origem está agora, e se o que ela diz mudou desde o cadastro. */
function ondeEsta(falas: readonly { id: string; marca: string }[], decisao: Decisao) {
  const mesma =
    falas.find((fala) => fala.id === decisao.fala && fala.marca === decisao.marca) ??
    falas.find((fala) => fala.marca === decisao.marca);
  if (mesma) return { fala: mesma.id, mudou: false };
  return { fala: falas.find((fala) => fala.id === decisao.fala)?.id ?? null, mudou: true };
}

/** No detalhe de uma tarefa: a reunião e a fala de onde ela veio, lidas na hora. */
export async function consultarOrigemDaTarefa(contexto: Contexto, tarefa: Id) {
  const decisao = await decisaoDe(contexto, tarefa);
  if (decisao?.situacao !== "aceita") return { origem: null };
  const transcricao = await transcricaoDe(contexto, decisao.transcricao);
  if (!transcricao) return { origem: null };
  const onde = ondeEsta(
    transcricao.utterances.map((fala) => ({ id: fala.id, marca: marcaDe(fala.text) })),
    decisao,
  );
  const fala = transcricao.utterances.find((item) => item.id === onde.fala);
  return {
    origem: {
      transcricao: decisao.transcricao,
      titulo: transcricao.title,
      em: new Date(transcricao.startedAt).toISOString(),
      fala: fala?.id ?? null,
      trecho: fala ? fala.text.slice(0, TAMANHO_DO_TRECHO).toWellFormed() : null,
      falante: fala ? falanteDe(transcricao, fala.speakerId).rotulo : null,
      mudou: onde.mudou,
      // O clique da pessoa grava o canal dela; só a regra cadastra por um trabalho.
      regra: decisao.canal === "trabalho",
    },
  };
}

async function guardarDecisao(
  contexto: Contexto,
  decisao: {
    tarefa: string;
    version: number;
    transcricao: string;
    fala: string;
    marca: string;
    marcaTitulo?: string | null | undefined;
    ordem: number;
    situacao: DecisaoDaSugestao["situacao"];
    revisao: number;
    versaoDaTarefa: number | null;
    canal: Canal;
  },
) {
  await sql`INSERT INTO meeting_suggestion_decisions (owner_id, id, version, transcript_id,
      utterance_id, utterance_print, title_print, ordinal, status, source_revision, task_version, changed_at,
      changed_channel)
    VALUES (${contexto.titular}, ${decisao.tarefa}, ${decisao.version}, ${decisao.transcricao},
      ${decisao.fala}, ${decisao.marca}, ${decisao.marcaTitulo ?? null}, ${decisao.ordem}, ${decisao.situacao},
      ${decisao.revisao}, ${decisao.versaoDaTarefa}, ${contexto.agora}, ${decisao.canal})
    ON CONFLICT (owner_id, id) DO UPDATE SET version = EXCLUDED.version,
      utterance_id = EXCLUDED.utterance_id, utterance_print = EXCLUDED.utterance_print, title_print = EXCLUDED.title_print,
      status = EXCLUDED.status, source_revision = EXCLUDED.source_revision,
      task_version = EXCLUDED.task_version, changed_at = EXCLUDED.changed_at,
      changed_channel = EXCLUDED.changed_channel`.execute(contexto.banco);
}

async function versaoDaTarefa(contexto: Contexto, id: string) {
  const [lida] = await lerResumosDeTarefas(contexto, [id as Id]);
  return lida?.version ?? null;
}

const sugestaoEntidade: Entidade = {
  tipo: "sugestaoDeTarefa",
  async ler(contexto, id) {
    const decisao = await decisaoDe(contexto, id);
    const proposta = await propostaDe(contexto, id);
    if (!decisao && !proposta) return null;
    const transcricao = await transcricaoDe(
      contexto,
      decisao?.transcricao ?? proposta?.transcricao ?? "",
    );
    if (!transcricao) return null;
    const atual = proposta?.revisao === transcricao.revision ? proposta.item : null;
    if (!decisao && !atual) return null;
    return {
      versao: decisao?.version ?? 1,
      campos: {
        status: decisao ? situacaoDaDecisao(decisao, transcricao.revision) : "aberta",
        ...(atual && { title: atual.titulo, due_on: atual.prazo, due_time: atual.hora }),
      },
      alteradoEm: decisao ? instante(decisao.alteradaEm.toISOString()) : contexto.agora,
      canal: decisao?.canal ?? "web",
    };
  },
  /** Só a criação à mão nasce por aqui, sem sugestão nenhuma. */
  async inserir(contexto, id, { campos, canal }) {
    const dados = tarefaDaFala.parse(campos);
    const transcricao = await transcricaoDe(contexto, dados.transcript);
    const fala = transcricao?.utterances.find((item) => item.id === dados.utterance);
    if (!fala) throw new Error("Fala ausente.");
    await guardarDecisao(contexto, {
      tarefa: id,
      version: 1,
      transcricao: dados.transcript,
      fala: fala.id,
      marca: marcaDe(fala.text),
      ordem: -1,
      situacao: "aceita",
      revisao: dados.revision,
      versaoDaTarefa: await versaoDaTarefa(contexto, id),
      canal,
    });
  },
  async atualizar(contexto, id, { campos, versao, canal }) {
    const situacao = campos.status === "recusada" ? "recusada" : "aceita";
    const proposta = await propostaDe(contexto, id);
    const anterior = await decisaoDe(contexto, id);
    const transcricao = proposta?.transcricao ?? anterior?.transcricao;
    const item = proposta?.item ?? anterior;
    if (!transcricao || !item) throw new Error("Sugestão ausente.");
    await guardarDecisao(contexto, {
      tarefa: id,
      version: versao,
      transcricao,
      fala: item.fala,
      marca: item.marca,
      marcaTitulo: item.marcaTitulo,
      ordem: item.ordem,
      situacao,
      revisao: proposta?.revisao ?? (anterior as Decisao).revisao,
      versaoDaTarefa: situacao === "aceita" ? await versaoDaTarefa(contexto, id) : null,
      canal,
    });
  },
  async remover() {
    throw new Error("Sugestão não se exclui: recusa-se.");
  },
};

const indisponivel = {
  code: "sugestao_indisponivel",
  message: "Esta sugestão mudou. Confira novamente.",
};

function criar(id: Id, campos: { title: string; due_on: string | null; due_time: string | null }) {
  return {
    comando: "criarTarefa",
    entityId: id,
    changes: {
      title: { next: campos.title },
      description: { next: "" },
      due_on: { next: campos.due_on },
      ...(campos.due_time && { due_time: { next: campos.due_time } }),
    },
  } satisfies ComandoJunto;
}

const reservado = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "tarefas.escrever",
  entidade: sugestaoEntidade,
  sigilosos: ["title"],
} as const;

const aceitarSugestao: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: aceiteDaSugestao,
  acaoUtil: true,
  jaCumprido: (atual) => atual.campos.status === "aceita",
  async impedimento(contexto, id) {
    const atual = await sugestaoEntidade.ler(contexto, id);
    return atual && atual.campos.status !== "recusada" ? null : indisponivel;
  },
  async junto(contexto, id, campos, atual) {
    const dados = aceiteDaSugestao.parse(campos);
    // Desfeita pela regra: a tarefa existe excluída, e o clique a traz de volta.
    if (atual.campos.status === "desfeita") {
      const decisao = await decisaoDe(contexto, id);
      return {
        comando: "restaurarTarefaEditada",
        entityId: id,
        observedVersion: (decisao?.versaoDaTarefa ?? 1) + 1,
        changes: {
          deleted: { seen: true, next: false },
          title: { seen: dados.title, next: dados.title },
          due_on: { seen: dados.due_on, next: dados.due_on },
          due_time: { seen: dados.due_time, next: dados.due_time },
        },
      };
    }
    return criar(id, dados);
  },
};

const recusarSugestao: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: recusaDaSugestao,
  jaCumprido: (atual) => atual.campos.status === "recusada",
  async impedimento(contexto, id) {
    const atual = await sugestaoEntidade.ler(contexto, id);
    return atual?.campos.status === "aberta" ? null : indisponivel;
  },
};

/** Sem IA: a pessoa escolhe a fala, escreve a tarefa e ela nasce ligada à reunião. */
const criarTarefaDaFala: ComandoComImpedimento = {
  ...reservado,
  operacao: "criar",
  campos: tarefaDaFala,
  acaoUtil: true,
  async impedimento(contexto, _id, campos) {
    if (!contexto.temCapacidade?.("arquivos:ler"))
      return { code: "sem_permissao", message: "Este acesso não permite ler a transcrição." };
    const dados = tarefaDaFala.parse(campos);
    const transcricao = await transcricaoDe(contexto, dados.transcript);
    if (!transcricao) return { code: "nao_encontrado", message: "Transcrição não encontrada." };
    const achada = transcricao.utterances.some((fala) => fala.id === dados.utterance);
    return transcricao.revision === dados.revision && achada
      ? null
      : { code: "versao_antiga", message: "A transcrição mudou. Confira novamente." };
  },
  async juntoNaCriacao(_contexto, id, campos) {
    return criar(id, tarefaDaFala.parse(campos));
  },
};

const procura = z.strictObject({
  revision: z.number().int().min(1),
  search_version: z.number().int().positive().nullable(),
  estimated_cents: z.number().int().min(0).max(2_147_483_647),
});

/** Grava o andamento e agenda o trabalho pago que procura as tarefas na transcrição. */
async function iniciarProcura(
  contexto: Contexto,
  id: Id,
  dados: {
    trabalho: string;
    revisao: number;
    centavos: number;
    versao: number;
    canal: Canal;
    agora: string;
  },
) {
  const { rows } = await sql<{ id: string }>`SELECT gen_random_uuid() AS id`.execute(
    contexto.banco,
  );
  const request = identificador(rows[0]?.id ?? "");
  await sql`INSERT INTO meeting_suggestion_state (owner_id, id, version, source_revision, status,
      request_id, estimated_cents, changed_at, changed_channel)
    VALUES (${contexto.titular}, ${id}, ${dados.versao}, ${dados.revisao}, 'gerando',
      ${request}, ${dados.centavos}, ${dados.agora}, ${dados.canal})
    ON CONFLICT (owner_id, id) DO UPDATE SET version = EXCLUDED.version,
      source_revision = EXCLUDED.source_revision, status = EXCLUDED.status,
      request_id = EXCLUDED.request_id, estimated_cents = EXCLUDED.estimated_cents,
      sent_utterances = NULL, sent_all = true, rule_waiting = false, changed_at = EXCLUDED.changed_at, changed_channel = EXCLUDED.changed_channel`.execute(
    contexto.banco,
  );
  await agendar(contexto, {
    id: request,
    modulo: "assistente",
    tipo: dados.trabalho,
    entidade: request,
  });
}

/**
 * A procura pedida por uma regra pessoal, num trabalho. Já pronta para a revisão atual com as
 * falas de que a regra precisa, nada se pede de novo: a mesma reunião não é paga duas vezes. Em
 * curso, a regra espera por ela.
 */
export async function procurarPorRegra(
  contexto: Contexto,
  id: Id,
  centavos: number,
  falas: readonly string[],
) {
  const atual = await transcricaoDe(contexto, id);
  if (!atual) return;
  const { rows } = await sql<{
    version: number;
    status: string;
    source_revision: number;
    sent_utterances: Enviadas | null;
    sent_all: boolean;
  }>`
    SELECT version, status, source_revision, sent_utterances, sent_all
    FROM meeting_suggestion_state
    WHERE owner_id = ${contexto.titular} AND id = ${id} FOR UPDATE`.execute(contexto.banco);
  const estado = rows[0];
  if (estado && estado.source_revision === atual.revision && estado.status !== "falhou") {
    if (estado.status !== "pronto") {
      await sql`UPDATE meeting_suggestion_state SET rule_waiting = true
        WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
      return;
    }
    const enviadas = new Set(estado.sent_utterances?.map(([fala]) => fala));
    if (estado.sent_all || falas.every((fala) => enviadas.has(fala))) return;
  }
  const versao = (estado?.version ?? 0) + 1;
  await iniciarProcura(contexto, id, {
    trabalho: TRABALHO_DA_PROCURA_POR_REGRA,
    revisao: atual.revision,
    centavos,
    versao,
    canal: "trabalho",
    agora: contexto.agora,
  });
  await anotarNoDiario(contexto, [{ tipo: "procuraDeTarefas", id, versao }]);
}

/** O calendário da reunião: o da regra que a publicou ou o do evento que a pessoa ligou. */
export async function calendarioDaTranscricao({ banco, titular }: Contexto, documento: string) {
  const { rows } = await sql<{ calendario: string | null }>`
    SELECT COALESCE(
      (SELECT r.calendar_id FROM meeting_publications p
        JOIN meeting_calendar_rules r ON r.owner_id = p.owner_id AND r.id = p.rule_id
        WHERE p.owner_id = ${titular} AND p.document_id = ${documento}
        ORDER BY p.version DESC LIMIT 1),
      (SELECT calendar_id FROM meeting_event_links
        WHERE owner_id = ${titular} AND document_id = ${documento} LIMIT 1)
    ) AS calendario`.execute(banco);
  return rows[0]?.calendario ?? null;
}

function comandoDeProcura(prever?: PreverResumo): ComandoComImpedimento {
  async function iniciar(
    contexto: Contexto,
    id: Id,
    alteracao: { campos: Record<string, unknown>; versao: number; agora: string; canal: Canal },
  ) {
    const dados = procura.parse(alteracao.campos);
    await iniciarProcura(contexto, id, {
      trabalho: TRABALHO_DAS_SUGESTOES,
      revisao: dados.revision,
      centavos: dados.estimated_cents,
      versao: alteracao.versao,
      canal: alteracao.canal,
      agora: alteracao.agora,
    });
  }
  const entidade: Entidade = {
    tipo: "procuraDeTarefas",
    async ler({ banco, titular }, id) {
      const { rows } = await sql<{
        version: number;
        status: string;
        changed_at: Date;
        changed_channel: Canal;
      }>`SELECT version, status, changed_at, changed_channel FROM meeting_suggestion_state
        WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
      const linha = rows[0];
      return linha
        ? {
            versao: linha.version,
            campos: { status: linha.status },
            alteradoEm: instante(linha.changed_at.toISOString()),
            canal: linha.changed_channel,
          }
        : null;
    },
    inserir: iniciar,
    atualizar: iniciar,
    async remover() {
      throw new Error("Operação indisponível.");
    },
  };
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.escrever",
    operacao: "criar",
    regravavel: true,
    entidade,
    campos: procura,
    async impedimento(contexto, id, campos) {
      if (!contexto.temCapacidade?.("arquivos:ler"))
        return { code: "sem_permissao", message: "Este acesso não permite ler a transcrição." };
      const dados = procura.parse(campos);
      const transcricao = await transcricaoDe(contexto, id);
      if (!transcricao) return { code: "nao_encontrado", message: "Transcrição não encontrada." };
      if (transcricao.revision !== dados.revision)
        return { code: "versao_antiga", message: "A transcrição mudou. Confira novamente." };
      const registro = await entidade.ler(contexto, id);
      if ((registro?.versao ?? null) !== dados.search_version)
        return { code: "versao_antiga", message: "As sugestões mudaram. Confira novamente." };
      if (registro && ["gerando", "executando"].includes(String(registro.campos.status)))
        return { code: "procura_em_andamento", message: "A procura já está em andamento." };
      const estimativa: PrevisaoDoResumo = prever
        ? await prever(contexto, id)
        : { codigo: "indisponivel" };
      if (estimativa.codigo === "teto_atingido")
        return {
          code: "teto_atingido",
          message: "O limite mensal da inteligência artificial foi atingido.",
        };
      if (estimativa.codigo !== "disponivel")
        return {
          code: "sem_permissao",
          message: "Autorize esta fonte nos Ajustes de inteligência artificial.",
        };
      if (estimativa.centavos !== dados.estimated_cents)
        return { code: "custo_alterado", message: "O custo previsto mudou. Confira novamente." };
      return null;
    },
  };
}

export function comandosDeSugestoes(prever?: PreverResumo) {
  return {
    procurarTarefasNaReuniao: comandoDeProcura(prever),
    aceitarSugestao,
    recusarSugestao,
    criarTarefaDaFala,
  };
}

export interface Promessa {
  chave: string;
  tarefaId: string;
  titulo: string;
  prazo: string | null;
  hora: string | null;
  falante: Falante;
  trecho: string;
  /** A fala de agora, inteira. */
  dito: string;
  transcricao: string;
  revisao: number;
  calendario: string | null;
  reuniaoEm: string;
  estado: "aberta" | "aceita";
}

type Recusa = { recusa: { code: string; message: string } };

/**
 * A fala em que a pessoa já decidiu: recusou em qualquer revisão, desfez, ou cadastrou à mão. A
 * comparação é pela fala, e não só pelo identificador da sugestão.
 */
const jaDecidida = (decisoes: readonly Decisao[], item: Guardada) =>
  decisoes.some(
    (decisao) =>
      (decisao.situacao !== "aceita" || decisao.canal !== "trabalho") &&
      (decisao.fala === item.fala || decisao.marca === item.marca),
  );

/**
 * As portas da regra pessoal (MC25-03), que roda num trabalho, sem sessão. O que a pessoa já
 * decidiu não aparece como aberto: a regra não o cadastra.
 */
export function criarPortasDePromessas(fontes: {
  seguidores: SeguidoresDeTarefas;
  novoId: () => Id;
}) {
  async function promessas(
    contexto: Contexto,
    filtro: { transcricao: Id } | { desde: string },
  ): Promise<Promessa[]> {
    const { rows } = await sql<{ transcricao: string; revisao: number; itens: Guardada[] }>`
      SELECT transcript_id AS transcricao, source_revision AS revisao, content -> 'itens' AS itens
      FROM meeting_derivatives WHERE owner_id = ${contexto.titular} AND kind = 'sugestoes'
        AND ${"transcricao" in filtro ? sql`transcript_id = ${filtro.transcricao}` : sql`created_at >= ${filtro.desde}`}
      ORDER BY created_at, id
    `.execute(contexto.banco);
    const lidas: Promessa[] = [];
    for (const { transcricao, revisao, itens } of rows) {
      const atual = await transcricaoDe(contexto, transcricao);
      if (atual?.revision !== revisao) continue;
      const decisoes = await decisoesDa(contexto, transcricao);
      const porTarefa = new Map(decisoes.map((decisao) => [decisao.tarefa, decisao]));
      const calendario = await calendarioDaTranscricao(contexto, transcricao);
      for (const item of itens) {
        const decisao = porTarefa.get(item.tarefa);
        const estado = decisao ? situacaoDaDecisao(decisao, revisao) : "aberta";
        if (estado !== "aberta" && estado !== "aceita") continue;
        if (estado === "aberta" && jaDecidida(decisoes, item)) continue;
        lidas.push({
          chave: item.tarefa,
          tarefaId: item.tarefa,
          titulo: item.titulo,
          prazo: item.prazo,
          hora: item.hora,
          falante: item.falante,
          trecho: item.trecho,
          dito: atual.utterances.find((fala) => fala.id === item.fala)?.text ?? item.trecho,
          transcricao,
          revisao,
          calendario,
          reuniaoEm: new Date(atual.startedAt).toISOString(),
          estado,
        });
      }
    }
    return lidas;
  }

  async function aceitarPromessa(
    contexto: Contexto,
    chave: Id,
  ): Promise<{ tarefa: Id; versao: number } | Recusa> {
    await travarContadorDeMudancas(contexto);
    const anterior = await decisaoDe(contexto, chave);
    if (anterior?.situacao === "aceita")
      return { tarefa: chave, versao: anterior.versaoDaTarefa ?? 1 };
    const proposta = await propostaDe(contexto, chave);
    const atual = proposta && (await transcricaoDe(contexto, proposta.transcricao));
    if (!proposta || atual?.revision !== proposta.revisao) return { recusa: indisponivel };
    if (anterior && situacaoDaDecisao(anterior, proposta.revisao) !== "aberta")
      return { recusa: indisponivel };
    const { item } = proposta;
    const criada = await criarTarefaDeRegra(
      contexto,
      { id: chave, titulo: item.titulo, prazo: item.prazo, hora: item.hora },
      fontes,
    );
    if (!criada)
      return {
        recusa: { code: "tarefa_ja_criada", message: "Esta tarefa já foi criada antes." },
      };
    if ("recusa" in criada) return criada;
    await guardarDecisao(contexto, {
      tarefa: chave,
      version: (anterior?.version ?? 1) + 1,
      transcricao: proposta.transcricao,
      fala: item.fala,
      marca: item.marca,
      marcaTitulo: item.marcaTitulo,
      ordem: item.ordem,
      situacao: "aceita",
      revisao: proposta.revisao,
      versaoDaTarefa: criada.versao,
      canal: "trabalho",
    });
    return { tarefa: chave, versao: criada.versao };
  }

  async function desfazerPromessa(
    contexto: Contexto,
    chave: Id,
    versao: number | null,
  ): Promise<{ feito: true } | Recusa> {
    await travarContadorDeMudancas(contexto);
    const decisao = await decisaoDe(contexto, chave);
    if (decisao?.situacao === "desfeita") return { feito: true };
    if (decisao && decisao.situacao !== "aceita") return { recusa: indisponivel };
    // Retirada a reunião, a decisão saiu com ela: vale a versão que a regra guardou.
    const nascida = decisao ? decisao.versaoDaTarefa : versao;
    if (nascida === null) return { recusa: indisponivel };
    if (!(await retirarTarefaDeRegra(contexto, chave, nascida, fontes)))
      return {
        recusa: { code: "tarefa_alterada", message: "A tarefa mudou e fica como está." },
      };
    if (!decisao) return { feito: true };
    await guardarDecisao(contexto, {
      ...decisao,
      version: decisao.version + 1,
      situacao: "desfeita",
      canal: "trabalho",
    });
    return { feito: true };
  }

  return { promessas, aceitarPromessa, desfazerPromessa };
}
