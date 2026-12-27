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
