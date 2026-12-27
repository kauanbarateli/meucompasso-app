/** Formatos dos comandos e das respostas da conta a pagar. */
import { z } from "zod";
import {
  CATEGORIAS,
  MOVIMENTOS,
  PERIODOS,
  TAMANHO_DO_NOME,
  TIPOS_DE_CONTA,
  VALOR_MAXIMO,
  VALOR_MINIMO,
} from "./dominio.ts";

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
const categoria = z.enum(CATEGORIAS).nullable();
const contaBancaria = z.uuid().nullable();
/**
 * A conta bancária e a categoria da baixa são opcionais. O valor é o que a pessoa viu: se mudou,
 * a baixa é conflito. Só falta com os valores ocultos.
 */
export const pagamento = z.object({
  paid_on: dia,
  amount_cents: centavos.optional(),
  account_id: contaBancaria.optional(),
  category: categoria.optional(),
});
export const pagamentoDesfeito = z.object({ paid_on: z.null() });
export const restauracao = z.object({ deleted: z.literal(false) });
export const valoresOcultos = z.object({ hidden: z.boolean() });

const saldoInicial = z.number().int().min(-VALOR_MAXIMO).max(VALOR_MAXIMO);
export const contaBancariaNova = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(TIPOS_DE_CONTA),
  initial_cents: saldoInicial,
});
export const contaBancariaEditada = contaBancariaNova.partial();
export const lancamentoNovo = z.object({
  kind: z.enum(MOVIMENTOS),
  amount_cents: centavos,
  occurred_on: dia,
  description: nome,
  category: categoria,
  account_id: contaBancaria,
  destination_id: contaBancaria,
});
/** O tipo não muda: apaga-se e lança-se de novo. */
export const lancamentoEditado = lancamentoNovo.omit({ kind: true }).partial();

export const semEntrada = z.object({});
/** Sem mês, vale o de hoje no fuso da conta. */
export const mesPedido = z.object({ mes: mes.optional() });
export const contaPedida = z.object({ id: z.uuid() });

const linha = z.object({
  id: z.string(),
  version: z.number().int(),
  nome: z.string(),
  /** Nulo: os valores estão ocultos, e o número não sai do serviço. */
  valor: z.number().int().nullable(),
  vencimento: z.string(),
  horaDoAviso: z.string().nullable(),
  pagaEm: z.string().nullable(),
});
export type LinhaDaConta = z.infer<typeof linha>;

const privacidade = { oculto: z.boolean(), versaoDaPreferencia: z.number().int() };
/** Nulo: oculto. */
const quantia = z.number().int().nullable();

export const respostaDoMes = z.object({
  ...privacidade,
  hoje: z.string(),
  /** Para a tela saber quando o dia vira. */
  fuso: z.string(),
  mes: z.string(),
  contas: z.array(linha),
  aPagar: quantia,
  vencidas: z.array(linha),
  vencidasAPagar: quantia,
});
export type MesLido = z.infer<typeof respostaDoMes>;

export const respostaDoPainel = z.object({
  ...privacidade,
  /** Sem conta bancária, é "sem saldo", que não é zero nem oculto. */
  temContasBancarias: z.boolean(),
  saldo: quantia,
  hoje: z.string(),
  fuso: z.string(),
  linhas: z.array(linha),
  faltam: z.number().int(),
});

export const respostaDaConta = linha
  .extend({
    ...privacidade,
    hoje: z.string(),
    /** Da baixa que vale. */
    contaBancaria: z.string().nullable(),
    categoria: z.enum(CATEGORIAS).nullable(),
    contasBancarias: z.array(z.object({ id: z.string(), nome: z.string() })),
  })
  .nullable();

const bancaria = z.object({ id: z.string(), nome: z.string() });

export const respostaDoExtrato = z.object({
  ...privacidade,
  temContasBancarias: z.boolean(),
  hoje: z.string(),
  mes: z.string(),
  contasBancarias: z.array(
    bancaria.extend({
      version: z.number().int(),
      tipo: z.enum(TIPOS_DE_CONTA),
      saldoInicial: quantia,
      saldo: quantia,
    }),
  ),
  /** Nulo: sem conta bancária, ou oculto. */
  saldo: quantia,
  resultado: quantia,
  lancamentos: z.array(
    z.object({
      id: z.string(),
      version: z.number().int(),
      tipo: z.enum(MOVIMENTOS),
      valor: z.number().int(),
      dia: z.string(),
      descricao: z.string(),
      categoria: z.enum(CATEGORIAS).nullable(),
      conta: z.string().nullable(),
      destino: z.string().nullable(),
      daBaixa: z.boolean(),
      /** A conta a pagar que o criou foi excluída: ele pode sair por aqui. */
      daContaExcluida: z.boolean(),
      previsto: z.boolean(),
    }),
  ),
});
export type ExtratoLido = z.infer<typeof respostaDoExtrato>;
export type LancamentoLido = ExtratoLido["lancamentos"][number];
export type ContaBancariaLida = ExtratoLido["contasBancarias"][number];

// Gastos por período (MC19-01).

/** Sem período, vale o mês. */
export const periodoPedido = z.object({ periodo: z.enum(PERIODOS).default("mes") });
export const diaPedido = z.object({ dia });

const soma = z.number().int();
export const respostaDosGastos = z.object({
  ...privacidade,
  hoje: z.string(),
  periodo: z.enum(PERIODOS),
  /** Nulo: oculto. Não sai número nem a forma do gráfico. */
  gastos: z
    .object({
      de: z.string(),
      ate: z.string(),
      total: soma,
      comparacao: z.object({
        ate: z.string(),
        atual: soma,
        anteriorDe: z.string(),
        anteriorAte: z.string(),
        anterior: soma,
      }),
      dias: z.array(
        z.object({
          dia: z.string(),
          gasto: soma,
          acumulado: soma,
          anterior: z.object({ dia: z.string(), gasto: soma, acumulado: soma }).nullable(),
        }),
      ),
      categorias: z.array(z.object({ categoria, valor: soma, porcentagem: z.number().int() })),
    })
    .nullable(),
});
export type GastosLidos = z.infer<typeof respostaDosGastos>;
export type SomaDosGastos = NonNullable<GastosLidos["gastos"]>;

export const respostaDoDiaDeGastos = z.object({
  ...privacidade,
  dia: z.string(),
  /** Vazia também quando os valores estão ocultos. */
  lancamentos: z.array(z.object({ id: z.string(), descricao: z.string(), categoria, valor: soma })),
});
export type DiaDeGastosLido = z.infer<typeof respostaDoDiaDeGastos>;
