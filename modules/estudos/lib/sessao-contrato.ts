import { diaCivil, instante } from "@app/base/tempo";
import { z } from "zod";

const dia = z.string().refine((texto) => {
  try {
    diaCivil(texto);
    return true;
  } catch {
    return false;
  }
});
const momento = z.string().refine((texto) => {
  try {
    instante(texto);
    return true;
  } catch {
    return false;
  }
});
/** O registro mantém o relógio aberto para que sobreviva à troca de página ou ao navegador. */
export const estadoDaSessao = z
  .strictObject({
    course_id: z.uuid(),
    subject_id: z.uuid(),
    lesson_id: z.uuid().nullable(),
    plan_id: z.uuid().nullable(),
    planned_id: z.uuid().nullable(),
    day: dia,
    status: z.enum(["andando", "pausada", "concluida", "desfeita"]),
    accumulated_ms: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    started_at: momento.nullable(),
    completed_at: momento.nullable().optional(),
    minutes: z.number().int().min(0).max(10_000_000).nullable(),
    complete_lesson: z.boolean().default(false),
    note: z
      .string()
      .max(10_000)
      .refine((texto) => !texto.includes("\u0000")),
  })
  .superRefine((estado, contexto) => {
    const concluida = estado.status === "concluida" || estado.status === "desfeita";
    if (
      (estado.status === "andando") !== (estado.started_at !== null) ||
      concluida !== (estado.minutes !== null) ||
      (estado.plan_id === null) !== (estado.planned_id === null) ||
      (estado.complete_lesson && (!concluida || !estado.lesson_id))
    )
      contexto.addIssue({ code: "custom", message: "Confira a situação da sessão." });
  });
export type EstadoDaSessao = z.infer<typeof estadoDaSessao>;
export const sessaoEmTexto = z.strictObject({
  state: z
    .string()
    .max(30_000)
    .refine((texto) => {
      try {
        return estadoDaSessao.safeParse(JSON.parse(texto)).success;
      } catch {
        return false;
      }
    }),
});
