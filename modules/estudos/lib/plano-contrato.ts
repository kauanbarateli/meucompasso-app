import { diaCivil } from "@app/base/tempo";
import { z } from "zod";
import { SESSAO_MINIMA } from "./distribuicao.ts";

const dia = z.string().refine((valor) => {
  try {
    diaCivil(valor);
    return true;
  } catch {
    return false;
  }
});
const minuto = z.number().int().min(0).max(1440);

const janela = {
  course_id: z.uuid(),
  subject_id: z.uuid(),
  exam_on: dia,
  minutes_per_day: z.number().int().min(SESSAO_MINIMA).max(1440),
  weekdays: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .refine((dias) => new Set(dias).size === dias.length),
  from: minuto,
  to: minuto,
  /** As aulas que a pessoa tirou do plano. */
  removed: z.array(z.uuid()).max(2000),
};
const faixaCabeUmaSessao = ({ from, to }: { from: number; to: number }) =>
  to - from >= SESSAO_MINIMA;

const sessao = z.strictObject({
  id: z.uuid(),
  date: dia,
  start: minuto,
  minutes: z.number().int().min(SESSAO_MINIMA).max(1440),
  kind: z.enum(["aula", "revisao_fim", "revisao_vespera"]),
  lesson_id: z.uuid().nullable(),
  part: z.number().int().min(1),
  parts: z.number().int().min(1),
});

export const janelaDoPlano = z.strictObject(janela).refine(faixaCabeUmaSessao);
/** A prévia de um plano novo, ou o replanejamento de um que já existe. */
export const pedidoDePrevia = z
  .strictObject({ ...janela, plan_id: z.uuid().nullable() })
  .refine(faixaCabeUmaSessao);
/** O que se aceita: a janela e as sessões novas, como a prévia mostrou. */
export const propostaDoPlano = z
  .strictObject({ ...janela, sessions: z.array(sessao).max(3000) })
  .refine(faixaCabeUmaSessao)
  .refine(({ sessions }) => new Set(sessions.map(({ id }) => id)).size === sessions.length);
export const planoGuardado = z.strictObject({
  ...janela,
  sessions: z.array(sessao.extend({ fixed: z.boolean() })),
});

export type Janela = z.infer<typeof janelaDoPlano>;
export type PlanoGuardado = z.infer<typeof planoGuardado>;
export type SessaoGuardada = PlanoGuardado["sessions"][number];

const emTexto = z
  .string()
  .max(900_000)
  .refine((texto) => {
    try {
      return propostaDoPlano.safeParse(JSON.parse(texto)).success;
    } catch {
      return false;
    }
  });
export const aceiteDoPlano = z.strictObject({ state: emTexto });
/**
 * A prévia viaja no corpo, num parâmetro só de texto, que também passa pela ponte do Mac.
 */
export const entradaDaPrevia = z.strictObject({
  pedido: z
    .string()
    .max(100_000)
    .refine((texto) => {
      try {
        return pedidoDePrevia.safeParse(JSON.parse(texto)).success;
      } catch {
        return false;
      }
    }),
});
export const fixacaoDaSessao = z.strictObject({ session_id: z.uuid(), fixed: z.boolean() });
export const exclusaoDoPlano = z.strictObject({ deleted: z.literal(true) });
