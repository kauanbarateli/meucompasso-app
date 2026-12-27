/** Formato validado dos comandos e das consultas da captura. */
import { z } from "zod";

/** O mesmo teto da descrição de uma tarefa: qualquer captura cabe inteira nela. */
export const LIMITES = { texto: 10_000, camposDoDestino: 8_000, lista: 200 } as const;

export const CODIGOS = {
  jaConvertida: "ja_convertida",
  destinoIndisponivel: "destino_indisponivel",
  destinoMudou: "destino_mudou",
} as const;

const id = z.uuid().toLowerCase();

/** Conta caracteres como o banco: um emoji vale um. O Postgres não guarda o nulo. */
const texto = z
  .string()
  .refine(
    (valor) =>
      !valor.includes("\u0000") && valor.trim().length > 0 && [...valor].length <= LIMITES.texto,
  );

export const novaCaptura = z.strictObject({ text: texto });
export const edicaoDeCaptura = z.strictObject({ text: texto, archived: z.boolean() }).partial();
export const restauracaoDeCaptura = z.strictObject({ deleted: z.literal(false) });

/**
 * `destination_fields` é o que o destino pede além do texto, em JSON: os campos do envelope são
 * simples, e a captura não conhece destino nenhum.
 */
export const conversao = z.strictObject({
  destination_type: z.string().regex(/^[a-z_]{1,40}$/),
  destination_id: id,
  destination_fields: z.string().max(LIMITES.camposDoDestino),
});
export const desfazimento = z.strictObject({
  destination_type: z.null(),
  destination_id: z.null(),
});

export const semEntrada = z.strictObject({});
/**
 * Sem nada, as listas. Com `id`, só aquela captura, onde ela estiver; com `antes`, a página de
 * pendentes mais antigas que a dita.
 */
export const listaPedida = z.strictObject({ id: id.optional(), antes: id.optional() });
export const origemPedida = z.strictObject({ id });

const capturaLida = z.object({
  id,
  version: z.number().int().positive(),
  text: z.string(),
  created_at: z.string(),
});
export const respostaCapturas = z.object({
  pendentes: z.array(capturaLida),
  arquivadas: z.array(capturaLida),
  convertidas: z.array(
    capturaLida.extend({
      /** `title` nulo: o destino foi excluído. A captura continua. */
      destination: z.object({ type: z.string(), id, title: z.string().nullable() }),
    }),
  ),
  /** Verdadeiro quando há mais pendentes que as mostradas. */
  mais: z.boolean(),
  /** A leitura veio só do que está neste aparelho, sem o serviço. */
  so_deste_aparelho: z.boolean().optional(),
});
export const respostaContagem = z.object({ pendentes: z.number().int().nonnegative() });
export const respostaOrigem = z.object({
  captura: capturaLida.pick({ id: true, text: true, created_at: true }).nullable(),
});

export type CapturaLida = z.infer<typeof capturaLida>;
export type ResumoDasCapturas = z.infer<typeof respostaCapturas>;
export type EntradaDeConversao = z.infer<typeof conversao>;
