/** Formatos dos comandos e das respostas da conta a pagar. */
import { z } from "zod";
import { TAMANHO_DO_NOME, VALOR_MAXIMO, VALOR_MINIMO } from "./dominio.ts";

const nome = z.string().trim().min(1).max(TAMANHO_DO_NOME);
const centavos = z.number().int().min(VALOR_MINIMO).max(VALOR_MAXIMO);
const dia = z.iso.date();
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const contaNova = z.object({
  name: nome,
  amount_cents: centavos,
  due_on: dia,
  alert_time: hora.nullable(),
});
export const contaEditada = contaNova.partial();
export const pagamento = z.object({ paid_on: dia });
export const pagamentoDesfeito = z.object({ paid_on: z.null() });
export const restauracao = z.object({ deleted: z.literal(false) });

export const semEntrada = z.object({});
/** Sem mês, vale o de hoje no fuso da conta. */
export const mesPedido = z.object({ mes: mes.optional() });
export const contaPedida = z.object({ id: z.uuid() });

const linha = z.object({
  id: z.string(),
  version: z.number().int(),
  nome: z.string(),
  valor: z.number().int(),
  vencimento: z.string(),
  horaDoAviso: z.string().nullable(),
  pagaEm: z.string().nullable(),
});
export type LinhaDaConta = z.infer<typeof linha>;

export const respostaDoMes = z.object({
  hoje: z.string(),
  mes: z.string(),
  contas: z.array(linha),
  aPagar: z.number().int(),
  vencidas: z.array(linha),
  vencidasAPagar: z.number().int(),
});
export type MesLido = z.infer<typeof respostaDoMes>;

export const respostaDoPainel = z.object({
  hoje: z.string(),
  fuso: z.string(),
  linhas: z.array(linha),
  faltam: z.number().int(),
});

export const respostaDaConta = linha.extend({ hoje: z.string() }).nullable();
