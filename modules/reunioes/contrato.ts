import { z } from "zod";
import { conferirLinhaDoTempo } from "./dominio.ts";

export const LIMITE_TRANSCRICAO_BYTES = 4_000_000;
export const idDaPublicacao = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

const inteiro = z.number().int();
const revisao = inteiro.min(1).max(2_147_483_647);
const falanteId = z.string().regex(/^s[1-9][0-9]{0,5}$/);
const tempoMs = inteiro.min(0).max(Number.MAX_SAFE_INTEGER);
const intervalo = { startMs: tempoMs, endMs: tempoMs };

const unicodeValido = (valor: string) => valor.isWellFormed() && !valor.includes("\0");
const texto = z.string().regex(/\S/).refine(unicodeValido);
const textoLimitado = (maximo: number) => texto.refine((valor) => [...valor].length <= maximo);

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
const transcricao = z.strictObject({
  schemaVersion: z.literal(1),
  sessionId: idDaPublicacao,
  publicationId: idDaPublicacao,
  revision: revisao,
  title: textoLimitado(512),
  startedAt: z.iso.datetime().regex(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/),
  durationMs: tempoMs,
  speakers: z.array(falante).min(1),
  utterances: z.array(fala).min(1),
  gaps: z.array(lacuna),
});

const aviso = {
  sessionId: idDaPublicacao,
  noticeVersion: z
    .string()
    .min(1)
    .refine(unicodeValido)
    .refine((valor) => [...valor].length <= 64),
};
const manual = z.strictObject({ ...aviso, mode: z.literal("manual") });
const calendario = z.strictObject({
  ...aviso,
  mode: z.literal("calendar"),
  ruleId: idDaPublicacao,
  ruleVersion: inteiro.min(1),
  occurrenceRef: z.string().regex(/^[A-Za-z0-9_-]{8,256}$/),
});

export type AutorizacaoManual = z.infer<typeof manual>;
export type Transcricao = z.infer<typeof transcricao>;

function problema(erro: z.ZodError) {
  return {
    code: erro.issues.some(({ code }) => code === "unrecognized_keys")
      ? ("campo_desconhecido" as const)
      : ("mensagem_invalida" as const),
  };
}

export function validarTranscricao(entrada: unknown) {
  const resultado = transcricao.safeParse(entrada);
  if (!resultado.success) return problema(resultado.error);
  const code = conferirLinhaDoTempo(resultado.data);
  return code ? { code } : { dados: resultado.data };
}

export function validarAutorizacao(entrada: unknown) {
  if (entrada && typeof entrada === "object" && "mode" in entrada && entrada.mode === "calendar") {
    const resultado = calendario.safeParse(entrada);
    return resultado.success
      ? { code: "calendario_indisponivel" as const }
      : problema(resultado.error);
  }
  const resultado = manual.safeParse(entrada);
  return resultado.success ? { dados: resultado.data } : problema(resultado.error);
}
