import { z } from "zod";
import { type Fonte, MODULOS_FONTE } from "./dominio.ts";

const fonte = z.union([
  z.strictObject({ module: z.enum(MODULOS_FONTE) }),
  z.strictObject({ connection_id: z.uuid().transform((id) => id.toLowerCase()) }),
]);
export type FonteNoContrato = z.infer<typeof fonte>;

export function formatoDaFonte(fonte: Fonte): FonteNoContrato {
  return "modulo" in fonte ? { module: fonte.modulo } : { connection_id: fonte.conexao };
}

export function fonteDoFormato(fonte: FonteNoContrato): Fonte {
  return "module" in fonte ? { modulo: fonte.module } : { conexao: fonte.connection_id };
}

const politica = z.string().min(1).max(120);
export const semEntrada = z.strictObject({});
export const respostaDoDia = z.discriminatedUnion("situacao", [
  z.strictObject({ situacao: z.literal("indisponivel") }),
  z.strictObject({ situacao: z.literal("sem_permissao"), fonte: z.string() }),
  z.strictObject({
    situacao: z.literal("encontrada"),
    fonte: z.string(),
    total: z.int().nonnegative(),
    registros: z.array(
      z.strictObject({
        id: z.uuid(),
        titulo: z.string(),
        destino: z.string(),
        hora: z.string().nullable(),
      }),
    ),
  }),
]);
export type RespostaDoDia = z.infer<typeof respostaDoDia>;
export const autorizarFonte = z.strictObject({ source: fonte, policy: politica });
export const alterarFonte = z.discriminatedUnion("enabled", [
  z.strictObject({ enabled: z.literal(false) }),
  z.strictObject({ enabled: z.literal(true), policy: politica }),
]);

export const respostaAjustesDaIa = z.strictObject({
  status: z.enum(["indisponivel", "sem_teto", "teto_atingido", "disponivel"]),
  policy: politica.nullable(),
  provider: z.string().nullable(),
  retention: z.string().nullable(),
  renews_at: z.iso.datetime().nullable(),
  timezone: z.string(),
  sources: z.array(
    z.strictObject({
      source: fonte,
      label: z.string(),
      data: z.string(),
      authorized: z.boolean(),
      available: z.boolean(),
      permission: z
        .strictObject({
          id: z.uuid(),
          version: z.int().positive(),
          enabled: z.boolean(),
          policy: politica,
        })
        .nullable(),
    }),
  ),
});

export type AjustesDaIa = z.infer<typeof respostaAjustesDaIa>;
