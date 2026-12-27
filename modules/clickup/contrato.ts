import { z } from "zod";

export const pedidoDeCatalogo = z.strictObject({ conexao: z.uuid() });

export const respostaCatalogo = z.object({
  itens: z.array(
    z.object({
      id: z.uuid(),
      workspace_id: z.string(),
      kind: z.enum(["workspace", "space", "list"]),
      external_id: z.string(),
      space_id: z.string(),
      name: z.string(),
      selected: z.boolean(),
      loaded_at: z.iso.datetime().nullable(),
      version: z.number().int().positive(),
    }),
  ),
  situacoes: z.array(
    z.object({
      id: z.uuid(),
      workspace_id: z.string(),
      original_status: z.string(),
      local_group: z.enum(["open", "in_progress", "done"]),
      version: z.number().int().positive(),
    }),
  ),
  cargas: z.array(
    z.object({
      workspace_id: z.string(),
      next_page: z.number().int(),
      quantidade: z.number().int(),
    }),
  ),
  perdas: z.number().int().nonnegative(),
  descobrindo: z.boolean(),
  esperando: z.boolean(),
});

export const semEntrada = z.strictObject({});

export const tarefaRecebida = z.object({
  id: z.string().min(1),
  titulo: z.string().min(1).max(200),
  descricao: z.string().max(10_000),
  espaco: z.string().min(1),
  lista: z.string().min(1),
  situacao: z.string().min(1),
  tipo: z.string().min(1),
  prazo: z.string().nullable(),
  fechadaEm: z.string().nullable(),
  responsaveis: z.array(z.string()),
  url: z.string().nullable(),
});

/** O identificador da tarefa vai em um caminho do provedor: só o que ele usa. */
const identificadorDaTarefa = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/);

export const pedidoDeBusca = z.strictObject({
  termo: z.string().trim().min(2).max(200),
  /** O ponto de onde a resposta anterior parou. */
  continuar: z.string().max(2_000).optional(),
});
export const pedidoDeTarefa = z.strictObject({
  identificador: identificadorDaTarefa,
  conexao: z.uuid().optional(),
});

const tarefaEncontrada = z.object({
  conexao: z.uuid(),
  conta: z.string(),
  workspace: z.string(),
  id: z.string(),
  titulo: z.string(),
  espaco: z.string(),
  lista: z.string(),
  responsaveis: z.array(z.string()),
  situacao: z.string(),
  prazo: z.iso.date().nullable(),
  url: z.url().nullable(),
});
const falhaDaBusca = z.object({
  conta: z.string(),
  motivo: z.enum(["reconectar", "indisponivel"]),
});
/** Preenchido quando o provedor pediu para esperar: antes disso não adianta continuar. */
const esperarSegundos = z.number().int().positive().nullable();

export const respostaDaBusca = z.object({
  tarefas: z.array(tarefaEncontrada),
  continuar: z.string().nullable(),
  parcial: z.boolean(),
  esperarSegundos,
  paginas: z.number().int().nonnegative(),
  semEspacos: z.boolean(),
  falhas: z.array(falhaDaBusca),
});
export const respostaDaTarefaDoClickUp = z.object({
  tarefa: tarefaEncontrada.nullable(),
  esperarSegundos,
  falhas: z.array(falhaDaBusca),
});

export type TarefaEncontrada = z.infer<typeof tarefaEncontrada>;
export type RespostaDaBusca = z.infer<typeof respostaDaBusca>;
