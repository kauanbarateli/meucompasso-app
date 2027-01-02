/** Os formatos do que a busca recebe e responde. */
import { z } from "zod";
import { lerEscolhas, TAMANHO_DO_TERMO } from "./dominio.ts";

const tipo = z.string().regex(/^[a-z0-9_]{1,40}$/);
const id = z.uuid().toLowerCase();

export const filtroDaBusca = z.strictObject({
  termo: z.string().max(TAMANHO_DO_TERMO),
  /** Um grupo só, com mais itens: é o "Ver mais". */
  grupo: tipo.optional(),
});
export const semEntrada = z.strictObject({});
export const abertura = z.strictObject({ record_type: tipo, record_id: id });

/** As trocas de atalho da conta, num texto só: o que se gravou é o que se compara. */
export const mudancaDosAtalhos = z.strictObject({
  combos: z
    .string()
    .max(4000)
    .refine((texto) => lerEscolhas(texto) !== null, "Combinação recusada."),
});
export const respostaDosAtalhos = z.strictObject({
  combos: z.string().max(4000),
  version: z.number().int().positive(),
});
export type RespostaDosAtalhos = z.infer<typeof respostaDosAtalhos>;

const parte = z.strictObject({ texto: z.string(), destaque: z.boolean() });
const destino = z.strictObject({
  tela: z.string().regex(/^\/[a-z-]*$/),
  parametro: z.string().regex(/^[a-z]{1,20}$/),
});
/** "voce": desativado em Ajustes. "operacao": desligado no serviço. */
const desativado = z.strictObject({ nome: z.string(), por: z.enum(["voce", "operacao"]) });

export const respostaDaBusca = z.strictObject({
  grupos: z.array(
    z.strictObject({
      tipo,
      nome: z.string(),
      destino,
      mais: z.boolean(),
      itens: z.array(
        z.strictObject({
          id,
          documento: id.optional(),
          /** Só em compromisso, no app local: o dia que abre a semana certa, em `?semana=`. */
          semana: z.iso.date().optional(),
          periodo: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .optional(),
          endereco: z
            .url()
            .refine((s) => {
              const u = new URL(s);
              return u.protocol === "https:" && !u.username && !u.password;
            })
            .optional(),
          titulo: z.array(parte),
          trecho: z.array(parte),
          origem: z.string().nullable(),
        }),
      ),
    }),
  ),
  desativados: z.array(desativado),
  /** Há registro que o índice ainda não leu. */
  preparando: z.boolean(),
  /** Uma parte da montagem do índice falhou de vez: pode faltar o que é antigo. */
  incompleta: z.boolean(),
  /** Nomes do que ficou fora da busca, no serviço ou no próprio aparelho. */
  fora: z.array(z.string()).optional(),
});
export type RespostaDaBusca = z.infer<typeof respostaDaBusca>;

export const respostaDosRecentes = z.strictObject({
  itens: z.array(
    z.strictObject({
      tipo,
      grupo: z.string(),
      destino,
      id,
      titulo: z.string(),
      documento: id.optional(),
      semana: z.iso.date().optional(),
      periodo: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional(),
      endereco: z
        .url()
        .refine((s) => {
          const u = new URL(s);
          return u.protocol === "https:" && !u.username && !u.password;
        })
        .optional(),
    }),
  ),
});
export type RespostaDosRecentes = z.infer<typeof respostaDosRecentes>;
