import { z } from "zod";
import { conferirLinhaDoTempo } from "./dominio.ts";

export const LIMITE_TRANSCRICAO_BYTES = 4_000_000;
export const LIMITES_DE_LISTAS = {
  speakers: 512,
  utterances: 36_000,
  gaps: 3_600,
  flags: 3,
} as const;
export const idDaPublicacao = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

const inteiro = z.number().int();
const revisao = inteiro.min(1).max(2_147_483_647);
const falanteId = z.string().regex(/^s[1-9][0-9]{0,5}$/);
const tempoMs = inteiro.min(0).max(Number.MAX_SAFE_INTEGER);
const intervalo = { startMs: tempoMs, endMs: tempoMs };

const unicodeValido = (valor: string) => valor.isWellFormed() && !valor.includes("\0");
const texto = z.string().regex(/\S/).refine(unicodeValido);
const cabeEm = (maximo: number) => (valor: string) =>
  valor.length <= maximo || (valor.length <= maximo * 2 && [...valor].length <= maximo);
const textoLimitado = (maximo: number) => texto.refine(cabeEm(maximo));

const falante = z.strictObject({
  id: falanteId,
  label: textoLimitado(256),
  labelStatus: z.enum(["provisional", "suggested", "confirmed"]),
});
const flags = z.array(z.enum(["inaudible", "overlap", "uncertainVoice"]));
const fala = z.strictObject({
  id: idDaPublicacao,
  speakerId: falanteId,
  ...intervalo,
  text: texto,
  flags: flags.refine((valores) => new Set(valores).size === valores.length),
});
const lacuna = z.strictObject({
  ...intervalo,
  kind: z.enum(["missing", "interrupted"]),
});
const lista = z.custom<unknown[]>(Array.isArray);
const envelope = z.strictObject({
  schemaVersion: z.literal(1),
  sessionId: idDaPublicacao,
  publicationId: idDaPublicacao,
  revision: revisao,
  title: textoLimitado(512),
  startedAt: z.iso.datetime().regex(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/),
  durationMs: tempoMs,
  speakers: lista,
  utterances: lista,
  gaps: lista,
});

const aviso = {
  sessionId: idDaPublicacao,
  noticeVersion: z.string().min(1).refine(unicodeValido).refine(cabeEm(64)),
};
const manual = z.strictObject({
  ...aviso,
  mode: z.literal("manual"),
  revision: revisao.optional(),
  takeOver: z.boolean().optional(),
  afterWithdrawal: z.boolean().optional(),
});
const calendario = z.strictObject({
  ...aviso,
  mode: z.literal("calendar"),
  revision: revisao.optional(),
  takeOver: z.boolean().optional(),
  ruleId: idDaPublicacao,
  ruleVersion: inteiro.min(1),
  occurrenceRef: z.string().regex(/^[A-Za-z0-9_-]{8,256}$/),
});

export type AutorizacaoManual = z.infer<typeof manual>;
export type AutorizacaoDeCalendario = z.infer<typeof calendario>;
export type Transcricao = Omit<z.infer<typeof envelope>, "speakers" | "utterances" | "gaps"> & {
  speakers: z.infer<typeof falante>[];
  utterances: z.infer<typeof fala>[];
  gaps: z.infer<typeof lacuna>[];
};

type ErroDeFormato = "campo_desconhecido" | "mensagem_invalida" | "lista_grande";
type Leitura<T> = { dados: T; code?: never } | { code: ErroDeFormato; dados?: never };

function lerObjeto<T>(esquema: z.ZodType<T> & { shape: object }, entrada: unknown): Leitura<T> {
  if (entrada && typeof entrada === "object" && !Array.isArray(entrada)) {
    for (const campo in entrada) {
      if (Object.hasOwn(entrada, campo) && !Object.hasOwn(esquema.shape, campo)) {
        return { code: "campo_desconhecido" };
      }
    }
  }
  const resultado = esquema.safeParse(entrada);
  return resultado.success ? { dados: resultado.data } : { code: "mensagem_invalida" };
}

function lerLista<T>(lista: unknown[], esquema: z.ZodType<T> & { shape: object }): Leitura<T[]> {
  const dados: T[] = [];
  for (const item of lista) {
    const lido = lerObjeto(esquema, item);
    if (lido.code) return { code: lido.code };
    dados.push(lido.dados);
  }
  return { dados };
}

export function validarTranscricao(entrada: unknown) {
  const lido = lerObjeto(envelope, entrada);
  if (lido.code) return { code: lido.code };
  const { speakers, utterances, gaps } = lido.dados;
  if (
    speakers.length > LIMITES_DE_LISTAS.speakers ||
    utterances.length > LIMITES_DE_LISTAS.utterances ||
    gaps.length > LIMITES_DE_LISTAS.gaps
  )
    return { code: "lista_grande" as const };
  if (!speakers.length || !utterances.length) return { code: "mensagem_invalida" as const };
  for (const item of utterances) {
    if (
      item &&
      typeof item === "object" &&
      "flags" in item &&
      Array.isArray(item.flags) &&
      item.flags.length > LIMITES_DE_LISTAS.flags
    ) {
      return { code: "lista_grande" as const };
    }
  }

  const falantes = lerLista(speakers, falante);
  if (falantes.code) return { code: falantes.code };
  const falas = lerLista(utterances, fala);
  if (falas.code) return { code: falas.code };
  const lacunas = lerLista(gaps, lacuna);
  if (lacunas.code) return { code: lacunas.code };

  const dados: Transcricao = {
    ...lido.dados,
    speakers: falantes.dados,
    utterances: falas.dados,
    gaps: lacunas.dados,
  };
  const code = conferirLinhaDoTempo(dados);
  return code ? { code } : { dados };
}

export function validarAutorizacao(entrada: unknown) {
  if (entrada && typeof entrada === "object" && "mode" in entrada && entrada.mode === "calendar") {
    return lerObjeto(calendario, entrada);
  }
  return lerObjeto(manual, entrada);
}

export const pedidoDeTranscricaoDaOcorrencia = z.strictObject({
  calendario: idDaPublicacao,
  ocorrencia: z.string().min(1).max(4096),
});
export const respostaDeTranscricaoDaOcorrencia = z.strictObject({
  document_id: idDaPublicacao.nullable(),
  started_at: z.iso.datetime().nullable().optional(),
});

export const pedidoDeTranscricao = z.strictObject({ id: idDaPublicacao });
export const pedidoDeResumo = z.strictObject({
  id: idDaPublicacao,
  estimate: z.literal("1").optional(),
});
export const pedidoDeTrechos = z.strictObject({
  id: idDaPublicacao,
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const cabecalhoDaLeitura = z.strictObject({
  title: z.string(),
  revision: revisao,
  startedAt: z.iso.datetime(),
  durationMs: tempoMs,
  speakers: z.array(falante),
});
export const blocoDaLeitura = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("fala"),
    id: idDaPublicacao,
    speakerId: falanteId,
    startMs: tempoMs,
    endMs: tempoMs,
    text: z.string(),
    flags,
    part: inteiro.min(0),
    parts: inteiro.min(1),
  }),
  z.strictObject({
    kind: z.literal("lacuna"),
    startMs: tempoMs,
    endMs: tempoMs,
    gapKind: z.enum(["missing", "interrupted"]),
  }),
]);
export const paginaDaLeitura = z.strictObject({
  /** A revisão de que os blocos saíram: diferente da do cabeçalho, a leitura recomeça. */
  revision: revisao,
  items: z.array(blocoDaLeitura),
  nextOffset: inteiro.min(0).nullable(),
});
export type CabecalhoDaLeitura = z.infer<typeof cabecalhoDaLeitura>;
export type BlocoDaLeitura = z.infer<typeof blocoDaLeitura>;
export const respostaConexoesDeTranscricao = z.strictObject({
  devices: z.array(
    z.strictObject({
      id: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      name: z.string(),
      app_version: z.string(),
      access_expired: z.boolean(),
      last_contact_at: z.iso.datetime(),
      last_received_at: z.iso.datetime().nullable(),
    }),
  ),
});

export const respostaRegrasDeTranscricao = z.strictObject({
  calendars: z.array(
    z.strictObject({
      calendar_id: z.uuid(),
      name: z.string(),
      next: z.strictObject({ title: z.string(), starts_at: z.iso.datetime() }).nullable(),
      rule: z
        .strictObject({
          id: z.uuid(),
          calendar_id: z.uuid(),
          enabled: z.boolean(),
          version: z.number().int().positive(),
        })
        .nullable(),
    }),
  ),
});

export const respostaDeCandidatosDeTranscricao = z.strictObject({
  link: z
    .strictObject({
      calendar_id: z.uuid(),
      occurrence_key: z.string(),
      version: z.number().int().positive(),
    })
    .nullable(),
  candidates: z.array(
    z.strictObject({
      calendar_id: z.uuid(),
      calendar_name: z.string(),
      occurrence_key: z.string(),
      occurrence_version: z.string(),
      title: z.string(),
      starts_at: z.iso.datetime(),
      ends_at: z.iso.datetime(),
    }),
  ),
});

export const respostaResumoDaReuniao = z.strictObject({
  revision: z.number().int().positive(),
  version: z.number().int().positive().nullable(),
  status: z.enum(["vazio", "gerando", "executando", "pronto", "falhou", "desatualizado"]),
  points: z.array(z.strictObject({ texto: z.string(), falas: z.array(idDaPublicacao).min(1) })),
  availability: z.enum([
    "disponivel",
    "sem_fontes",
    "sem_teto",
    "teto_atingido",
    "indisponivel",
    "aceite_pendente",
    "fonte_repetida",
  ]),
  estimated_cents: z.number().int().nonnegative().nullable(),
  parts: z.number().int().positive().nullable(),
});
export type ResumoDaReuniao = z.infer<typeof respostaResumoDaReuniao>;

/** Como este registro aparece quando ligado a outro (ADR 0099). O Mac sem rede usa o mesmo. */
export const TIPO_VINCULAVEL = { tipo: "reuniao", titulo: "Reuniões", icone: "legenda" } as const;

const situacaoDoFalante = z.enum(["provisional", "suggested", "confirmed"]);
// Os mesmos limites da tarefa, que os confere de novo ao nascer pelo comando dela.
const tituloDaTarefa = z
  .string()
  .max(400)
  .refine((valor) => valor.trim().length > 0 && [...valor].length <= 200 && !valor.includes("\0"));
const prazoDaTarefa = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();
const horaDaTarefa = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();

/** Aceitar é o clique em uma sugestão: os campos são os que a pessoa viu e, se quis, corrigiu. */
export const aceiteDaSugestao = z.strictObject({
  status: z.literal("aceita"),
  title: tituloDaTarefa,
  due_on: prazoDaTarefa,
  due_time: horaDaTarefa,
});
export const recusaDaSugestao = z.strictObject({ status: z.literal("recusada") });
export const tarefaDaFala = z
  .strictObject({
    transcript: idDaPublicacao,
    revision: z.number().int().min(1),
    utterance: idDaPublicacao,
    title: tituloDaTarefa,
    due_on: prazoDaTarefa,
    due_time: horaDaTarefa,
  })
  .refine((campos) => !campos.due_time || campos.due_on !== null);

export const respostaSugestoesDaReuniao = z.strictObject({
  revision: z.number().int().min(1),
  version: z.number().int().positive().nullable(),
  status: z.enum(["vazio", "gerando", "executando", "pronto", "falhou", "desatualizado"]),
  availability: z.string(),
  estimated_cents: z.number().int().min(0).nullable(),
  sent_all: z.boolean(),
  items: z.array(
    z.strictObject({
      tarefa: z.uuid(),
      version: z.number().int().positive(),
      situacao: z.enum(["aberta", "desfeita"]),
      titulo: z.string(),
      prazo: z.string().nullable(),
      hora: z.string().nullable(),
      fala: z.string(),
      falante: z.strictObject({ rotulo: z.string(), situacao: situacaoDoFalante }),
      trecho: z.string(),
    }),
  ),
  cadastradas: z.array(
    z.strictObject({
      tarefa: z.uuid(),
      titulo: z.string().nullable(),
      fala: z.string().nullable(),
      mudou: z.boolean(),
    }),
  ),
});
export type SugestoesDaReuniao = z.infer<typeof respostaSugestoesDaReuniao>;
export const pedidoDeOrigemDaTarefa = z.strictObject({ id: z.uuid() });
export const respostaOrigemDaTarefa = z.strictObject({
  origem: z
    .strictObject({
      transcricao: z.string(),
      titulo: z.string(),
      em: z.string(),
      fala: z.string().nullable(),
      trecho: z.string().nullable(),
      falante: z.string().nullable(),
      mudou: z.boolean(),
      /** Uma regra pessoal cadastrou, sem o clique. */
      regra: z.boolean(),
    })
    .nullable(),
});
