import { z } from "zod";
import { CUSTO_DA_SENHA, FORMATO_DO_COFRE } from "./dominio.ts";

const custo = z.strictObject({
  algorithm: z.literal(CUSTO_DA_SENHA.algorithm),
  version: z.literal(CUSTO_DA_SENHA.version),
  memory_kib: z.literal(CUSTO_DA_SENHA.memory_kib),
  iterations: z.literal(CUSTO_DA_SENHA.iterations),
  parallelism: z.literal(CUSTO_DA_SENHA.parallelism),
  salt_bytes: z.literal(CUSTO_DA_SENHA.salt_bytes),
});
const salGuardado = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/);
const resumo = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const envelope = z.string().regex(/^A[Q-Za-f][A-Za-z0-9_-]{79}[AQgw]$/);

/** Confere o formato e a lista fechada antes de iniciar o trabalhador. */
export function conferirFormatoDoCofre(formato: unknown, kdf: unknown, sal: unknown) {
  if (formato !== FORMATO_DO_COFRE) throw new Error("versao_desconhecida");
  if (!custo.safeParse(kdf).success || !salGuardado.safeParse(sal).success) {
    throw new Error("custo_recusado");
  }
}

export const configuracaoDoCofre = z.strictObject({
  format: z.literal(FORMATO_DO_COFRE),
  kdf: custo,
  password_salt: salGuardado,
  password_envelope: envelope,
  password_verifier_hash: resumo,
  recovery_envelope: envelope,
  recovery_verifier_hash: resumo,
  key_proof_hash: resumo,
  pass_proof_hash: resumo,
});

export type ConfiguracaoDoCofre = z.infer<typeof configuracaoDoCofre>;

const idDoCofre = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const pedidoDeConfiguracao = configuracaoDoCofre.extend({ vault_id: idDoCofre });
export const pedidoDeConfirmacao = z.strictObject({
  vault_id: idDoCofre,
  revision: z.number().int().positive(),
  state: z.literal("confirmed"),
});
/** Troca as duas vias sem alterar a chave que protege os itens. */
export const pedidoDeTroca = z.strictObject({
  vault_id: idDoCofre,
  revision: z.number().int().positive(),
  generation: z.number().int().positive().safe(),
  verifier: resumo,
  proof: resumo,
  password_salt: salGuardado,
  password_envelope: envelope,
  password_verifier_hash: resumo,
  recovery_envelope: envelope,
  recovery_verifier_hash: resumo,
});

/** A confirmação é explícita: a senha é da conta e nunca é gravada pelo Cofre. */
export const pedidoDeReinicio = z.strictObject({
  vault_id: idDoCofre,
  revision: z.number().int().positive(),
  generation: z.number().int().positive().safe(),
  account_password: z.string().min(1).max(1024),
  confirm: z.literal(true),
});

/** As provas só seguem no corpo de operações privadas e nunca no diário. */
export const pedidoDeAbertura = z.strictObject({
  vault_id: idDoCofre,
  verifier: resumo,
});
export const pedidoDePasse = z.strictObject({
  vault_id: idDoCofre,
  generation: z.number().int().positive().safe(),
  proof: resumo,
});
export const pedidoDeBloqueio = z.strictObject({
  vault_id: idDoCofre,
  generation: z.number().int().positive().safe(),
  authorization: resumo,
});

/** Campos internos cifrados conforme o formato 1 do PR-08. */
export const conteudoDoItem = z.strictObject({
  title: z.string(),
  kind: z.enum(["login", "note"]),
  username: z.string(),
  password: z.string(),
  url: z.string(),
  note: z.string(),
});
export type ConteudoDoItem = z.infer<typeof conteudoDoItem>;

const envelopeDoItem = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .refine((texto) => {
    if (texto.length > 43730 || texto.length % 4 === 1) return false;
    const bytes = Math.floor((texto.length * 3) / 4);
    const final = texto.at(-1) ?? "";
    const canonico =
      bytes % 3 === 0 ||
      (bytes % 3 === 1 ? /^[AQgw]$/.test(final) : /^[AEIMQUYcgkosw048]$/.test(final));
    return (
      bytes >= 285 &&
      bytes <= 32797 &&
      (bytes - 29) % 256 === 0 &&
      /^A[Q-Za-f]/.test(texto) &&
      canonico
    );
  });
export const pedidoDeItem = z.strictObject({
  vault_id: idDoCofre,
  generation: z.number().int().positive().safe(),
  envelope: envelopeDoItem,
  deleted: z.boolean(),
});
export const pedidoDeLista = pedidoDeBloqueio.extend({ after: idDoCofre.optional() });

export const situacaoDoCofre = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("empty") }),
  z.strictObject({
    state: z.enum(["unconfirmed", "confirmed"]),
    vault_id: idDoCofre,
    format: z.literal(FORMATO_DO_COFRE),
    kdf: custo,
    password_salt: salGuardado,
    revision: z.number().int().positive(),
    generation: z.number().int().positive(),
  }),
]);
export type SituacaoDoCofre = z.infer<typeof situacaoDoCofre>;
