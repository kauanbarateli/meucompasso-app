import { diaCivil } from "@app/base/tempo";
import { z } from "zod";

const nome = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((valor) => !valor.includes("\u0000"));
const data = z.string().refine((valor) => {
  try {
    diaCivil(valor);
    return true;
  } catch {
    return false;
  }
});
const aula = z.strictObject({
  id: z.uuid(),
  name: nome,
  minutes: z.number().int().min(1).max(1440),
  completed: z.boolean(),
});
const materia = z.strictObject({
  id: z.uuid(),
  name: nome,
  subject: z.string().max(500),
  status: z.enum(["a_comecar", "em_andamento", "concluida"]),
  icon: z.enum(["book", "type", "palette", "panels", "graduation"]),
  exam_name: nome.nullable(),
  exam_on: data.nullable(),
  lessons: z.array(aula).max(2000),
});
export const estadoDoCurso = z
  .strictObject({
    name: nome,
    project_id: z.uuid().nullable(),
    notebook_id: z.uuid().nullable(),
    subjects: z.array(materia).max(200),
  })
  .superRefine((curso, contexto) => {
    const identificadores = curso.subjects.flatMap((item) => [
      item.id,
      ...item.lessons.map((a) => a.id),
    ]);
    if (new Set(identificadores).size !== identificadores.length)
      contexto.addIssue({ code: "custom", message: "Identificador repetido." });
  });

const estadoEmTexto = z
  .string()
  .max(100_000)
  .refine((texto) => {
    try {
      return estadoDoCurso.safeParse(JSON.parse(texto)).success;
    } catch {
      return false;
    }
  });
export const aceiteDoCurso = z.strictObject({
  state: estadoEmTexto,
  notebook_name: nome.nullable(),
});
export const edicaoDoCurso = z.strictObject({ state: estadoEmTexto });
export const exclusaoDoCurso = z.strictObject({ deleted: z.literal(true) });
export const restauracaoDoCurso = z.strictObject({ deleted: z.literal(false) });
export const semEntrada = z.strictObject({});
export const cursoPedido = z.strictObject({ id: z.uuid() });

export const selecaoDeCurso = z.strictObject({ selected: z.uuid().nullable() });

/** Registro posterior iniciado por uma captura. */
export const sessaoDaCaptura = z
  .strictObject({
    course_id: z.uuid(),
    subject_id: z.uuid(),
    day: data,
    minutes: z.number().int().min(0).max(10_000_000),
    confirmed: z.enum(["sim", "nao"]).default("nao"),
  })
  .refine((valor) => valor.minutes <= 240 || valor.confirmed === "sim");

export { type EstadoDaSessao, estadoDaSessao } from "./lib/sessao-contrato.ts";
