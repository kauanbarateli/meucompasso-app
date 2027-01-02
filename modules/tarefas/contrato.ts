/** Formato validado dos comandos e das consultas, com os limites do módulo. */
import { diaCivil, fuso, instante } from "@app/base/tempo";
import { z } from "zod";
import { COLUNAS_DO_QUADRO } from "./dominio.ts";

export const LIMITES = { titulo: 200, descricao: 10_000 } as const;

/** Conta caracteres como o banco: um emoji vale um. O Postgres não guarda o nulo. */
const texto = (maximo: number) =>
  z.string().refine((valor) => !valor.includes("\u0000") && [...valor].length <= maximo);

const titulo = texto(LIMITES.titulo);
const descricao = texto(LIMITES.descricao);
const hora = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const prazo = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();

/** Sem valor padrão: quem cria manda tudo, e criação incompleta é recusada. */
export const novaTarefa = z
  .object({
    title: titulo,
    description: descricao,
    due_on: prazo,
    due_time: hora.optional(),
  })
  .refine((campos) => !campos.due_time || campos.due_on !== null);

export const edicaoDeTarefa = z
  .object({ title: titulo, description: descricao, due_on: prazo, due_time: hora })
  .partial()
  .refine(
    (campos) =>
      campos.due_time === undefined ||
      (campos.due_on !== undefined && (!campos.due_time || campos.due_on !== null)),
  );

/** A situação não se edita: cada mudança tem o próprio comando e um só destino. */
export const inicioDeTarefa = z.object({ status: z.literal("in_progress") });
export const pausaDeTarefa = z.object({ status: z.literal("paused") });
export const cancelamentoDeTarefa = z.object({ status: z.literal("cancelled") });
export const exclusaoDeTarefa = z.strictObject({});
export const restauracaoDeTarefa = z.object({ deleted: z.literal(false) });
export const restauracaoComEdicao = z
  .strictObject({
    deleted: z.literal(false),
    title: titulo,
    due_on: prazo,
    due_time: hora,
  })
  .refine((campos) => !campos.due_time || campos.due_on !== null);
export const conclusaoDeTarefa = z.object({ status: z.literal("done") });
export const reaberturaDeTarefa = z.object({ status: z.literal("open") });

export const movimentoDaTarefa = z.strictObject({
  board_move: z.strictObject({
    source_column: z.enum(COLUNAS_DO_QUADRO),
    column: z.enum(COLUNAS_DO_QUADRO),
    before_id: z.uuid().toLowerCase().nullable(),
  }),
});

export const semEntrada = z.object({});
export const filtroDeTarefas = z.object({
  status: z.enum(["open", "in_progress", "paused", "done", "cancelled", "deleted"]).optional(),
});
/** O que um agente de fora pode pedir: a lixeira fica de fora. */
export const filtroDeTarefasDoAgente = z.strictObject({
  status: z.enum(["open", "in_progress", "paused", "done", "cancelled"]).optional(),
});

export const tarefaPedida = z.object({ id: z.uuid().toLowerCase() });

const reconhecido = (ler: (texto: string) => unknown) => (texto: string) => {
  try {
    ler(texto);
    return true;
  } catch {
    return false;
  }
};
const diaLido = z.string().refine(reconhecido(diaCivil));
const instanteLido = z.string().refine(reconhecido(instante));
const fusoLido = z.string().refine(reconhecido(fuso));

/** Formato da leitura que alimenta o bloco e o contador. */
export const respostaTarefasDeHoje = z.object({
  hoje: diaLido,
  fuso: fusoLido,
  tarefas: z.array(
    z.object({
      id: z.uuid(),
      version: z.number().int().positive(),
      title: titulo,
      description: descricao,
      due_on: diaLido.nullable(),
      due_time: hora.optional(),
      status: z.enum(["open", "in_progress", "paused", "done", "cancelled"]),
      completed_at: instanteLido.nullable(),
      atrasada: z.boolean(),
      source: z
        .object({
          id: z.string(),
          name: z.string(),
          original_status: z.string(),
          pending: z.boolean().optional(),
          move_command: z.string().optional(),
          space: z.string().optional(),
          list: z.string().optional(),
          url: z.string().nullable().optional(),
          outdated: z.boolean().optional(),
        })
        .optional(),
    }),
  ),
  abertas: z.number().int().nonnegative(),
  concluidas: z.number().int().nonnegative(),
  /** Só quando uma origem de fora não respondeu; o Mac anterior ignora o campo. */
  indisponiveis: z.array(z.string()).optional(),
});

/** Leitura limitada de tarefas abertas com prazo para Seu dia. */
export const respostaTarefasDoSeuDia = z.object({
  hoje: diaLido,
  fuso: fusoLido,
  tarefas: z
    .array(
      respostaTarefasDeHoje.shape.tarefas.element
        .omit({ atrasada: true })
        .extend({ due_time: hora }),
    )
    .max(6),
});
