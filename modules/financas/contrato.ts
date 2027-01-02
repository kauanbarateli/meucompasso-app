/** Formatos dos comandos e das respostas da conta a pagar. */
import { z } from "zod";
import {
  CATEGORIAS,
  CATEGORIAS_DE_GASTO,
  MOVIMENTOS,
  PARCELAS_NO_MAXIMO,
  PERIODOS,
  SITUACOES_DA_FATURA,
  TAMANHO_DO_NOME,
  TAMANHO_DO_NOME_DA_META,
  TAMANHO_DO_NOME_DO_CARTAO,
  TIPOS_DE_CONTA,
  TIPOS_DE_ITEM,
  VALOR_MAXIMO,
  VALOR_MINIMO,
} from "./dominio.ts";
import { LIMITE_DO_EXTRATO, LINHAS_DO_EXTRATO } from "./lib/extrato.ts";
import { FREQUENCIAS } from "./lib/repeticao.ts";

/** O mapa é dado pela pessoa; nada na posição das colunas é presumido pelo serviço. */
export const mapaDoExtrato = z.strictObject({
  colunas: z
    .strictObject({
      dia: z.number().int().min(0).max(999),
      descricao: z.number().int().min(0).max(999),
      valor: z.number().int().min(0).max(999),
    })
    .refine(({ dia, descricao, valor }) => new Set([dia, descricao, valor]).size === 3),
  data: z.enum(["dia_mes_ano", "mes_dia_ano", "ano_mes_dia"]),
  decimal: z.enum([",", "."]),
  sinalPositivo: z.enum(["entrada", "saida"]),
  primeiraLinha: z.enum(["cabecalho", "dados"]),
  separador: z.enum([",", ";", "\t"]).optional(),
});

const possibilidadeDoExtrato = z.object({
  id: z.string(),
  tipo: z.enum(["conta_a_pagar", "lancamento"]),
  dia: z.string(),
  centavos: z.number().int(),
  version: z.number().int(),
  description: z.string().nullable(),
  account_id: z.string().nullable(),
  /** `importado`: veio de outra importação, e nenhuma linha deste arquivo o reconheceu. */
  origin: z.enum(["conta_em_aberto", "conta_paga", "lancamento", "transferencia", "importado"]),
});
export type OrigemDoVinculo = z.infer<typeof possibilidadeDoExtrato>["origin"];
const linhaPreviaDoExtrato = z.union([
  z.object({
    situacao: z.literal("erro"),
    linha: z.number().int(),
    erro: z.enum(["coluna_ausente", "data_invalida", "descricao_invalida", "valor_invalido"]),
  }),
  z.object({
    situacao: z.enum(["conhecida", "nova", "possivel_vinculo"]),
    linha: z.number().int(),
    dia: z.string(),
    descricao: z.string(),
    centavos: z.number().int(),
    repeticao: z.number().int(),
    possiveis: z.array(possibilidadeDoExtrato),
  }),
]);
export const respostaDaPreviaDeExtrato = z.object({
  oculto: z.boolean(),
  versaoDaPreferencia: z.number().int(),
  linhas: z.array(linhaPreviaDoExtrato),
  codificacao: z.string(),
  separador: z.string().nullable(),
  identidadeConta: z.enum(["nao_confirmada", "correspondente", "divergente"]).optional(),
});
export type PreviaDeExtrato = z.infer<typeof respostaDaPreviaDeExtrato>;

const nome = z.string().trim().min(1).max(TAMANHO_DO_NOME);
const centavos = z.number().int().min(VALOR_MINIMO).max(VALOR_MAXIMO);
const dia = z.iso.date();
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const dadosDaContaAPagar = z.object({
  name: nome,
  amount_cents: centavos,
  due_on: dia,
  alert_time: hora.nullable(),
});
const sentido = z.enum(["pagar", "receber"]);
/** Sem sentido, é a pagar. O sentido não muda depois. */
export const contaNova = dadosDaContaAPagar.extend({ direction: sentido.optional() });
export const contaEditada = dadosDaContaAPagar.partial();
const categoria = z.enum(CATEGORIAS).nullable();
const contaBancaria = z.uuid().nullable();
/** Na soma dos gastos entram também os juros da fatura. */
const categoriaDeGasto = z.enum(CATEGORIAS_DE_GASTO).nullable();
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

export const repeticaoNova = z.object({
  name: nome,
  amount_cents: centavos,
  direction: sentido.optional(),
  frequency: z.enum(FREQUENCIAS),
  starts_on: dia,
  until_on: dia.nullable(),
  alert_time: hora.nullable(),
});
/** Pausar, retomar, encerrar (ou reabrir) e desfazer a última divisão. */
export const repeticaoMudada = z
  .object({ paused: z.boolean(), until_on: dia.nullable(), successor_id: z.null() })
  .partial();
/** "Esta e as próximas", a partir do vencimento `from_on`. */
export const repeticaoDividida = z.object({
  previous_id: z.uuid(),
  from_on: dia,
  due_on: dia,
  name: nome,
  amount_cents: centavos,
  alert_time: hora.nullable(),
});
/** Os dois da fila não levam valores: eles saem da regra, no serviço. */
export const ocorrenciaGerada = z.object({
  series_id: z.uuid(),
  period: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/),
});
export const ocorrenciaAcertada = z.object({ rule_mark: z.string().max(80) });

export const semEntrada = z.object({});
/** Sem mês, vale o de hoje no fuso da conta. */
export const mesPedido = z.object({ mes: mes.optional() });
export const contaPedida = z.object({ id: z.uuid() });

const linhaDoArquivo = z.number().int().min(1);
/** O que a pessoa escolheu para uma linha da prévia; `line` é o número que a prévia deu a ela. */
export const escolhaDoExtrato = z.discriminatedUnion("action", [
  z.strictObject({
    line: linhaDoArquivo,
    action: z.literal("criar"),
    category: categoria.optional(),
  }),
  z.strictObject({
    line: linhaDoArquivo,
    action: z.literal("vincular"),
    target_id: z.uuid(),
    target_version: z.number().int().min(1),
    /** Só vale quando o vínculo registra a baixa de uma conta em aberto. */
    category: categoria.optional(),
  }),
  z.strictObject({ line: linhaDoArquivo, action: z.literal("ignorar") }),
]);
export type EscolhaDoExtrato = z.infer<typeof escolhaDoExtrato>;
/** O arquivo vai de novo na confirmação: o serviço refaz a prévia e não confia em valor lido fora. */
export const extratoImportado = z.object({
  account_id: z.uuid(),
  format: z.enum(["csv", "ofx"]),
  content: z
    .string()
    .min(1)
    .max(Math.ceil(LIMITE_DO_EXTRATO / 3) * 4),
  mapping: mapaDoExtrato.optional(),
  choices: z.array(escolhaDoExtrato).max(LINHAS_DO_EXTRATO),
});
export const extratoRevertido = z.object({ reverted: z.literal(true) });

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

const total = z.number().int();
/** Nulo, respondido como 404: a conta bancária não existe para quem pede. */
export const respostaDasImportacoes = z
  .object({
    ...privacidade,
    /** As colunas escolhidas na última importação em CSV, para a tela não perguntar de novo. */
    formato: mapaDoExtrato.nullable(),
    lotes: z.array(
      z.object({
        id: z.string(),
        version: z.number().int(),
        criadoEm: z.string(),
        revertido: z.boolean(),
        gravados: total,
        /** Inclui as baixas. */
        vinculados: total,
        baixas: total,
        conhecidos: total,
        erros: total,
        ignorados: total,
        /** Linhas cujo efeito a reversão desfez ou desvinculou. */
        desfeitos: total,
        /** O que ficou depois da reversão, porque a pessoa mudou ou usou. */
        mantidos: z.array(
          z.object({
            linha: total,
            dia: z.string(),
            descricao: z.string(),
            /** Alterado por você, usado num pagamento de fatura ou em outra importação. */
            motivo: z.enum(["alterado", "fatura", "outro_extrato"]),
            centavos: quantia,
          }),
        ),
      }),
    ),
  })
  .nullable();
export type ImportacoesLidas = z.infer<typeof respostaDasImportacoes>;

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

const repeticao = z.object({
  id: z.string(),
  version: z.number().int(),
  frequencia: z.enum(FREQUENCIAS),
  nome: z.string(),
  valor: z.number().int().nullable(),
  horaDoAviso: z.string().nullable(),
  ate: z.string().nullable(),
  pausada: z.boolean(),
  /** A regra que a sucedeu, por "esta e as próximas". */
  sucessora: z.string().nullable(),
});
export type RepeticaoLida = z.infer<typeof repeticao>;

export const respostaDaConta = linha
  .extend({
    ...privacidade,
    sentido,
    repeticao: repeticao.nullable(),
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

/** O que ainda se espera no mês. É previsão: nada disto está no saldo nem no resultado. */
export const respostaDaPrevisao = z.object({
  ...privacidade,
  hoje: z.string(),
  fuso: z.string(),
  mes: z.string(),
  /** Em aberto: os do mês e os atrasados de antes. */
  aReceber: quantia,
  aPagar: quantia,
  /** Os valores a receber do mês, recebidos ou não, e os atrasados. */
  receber: z.array(linha),
});
export type PrevisaoLida = z.infer<typeof respostaDaPrevisao>;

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
      categorias: z.array(
        z.object({ categoria: categoriaDeGasto, valor: soma, porcentagem: z.number().int() }),
      ),
    })
    .nullable(),
});
export type GastosLidos = z.infer<typeof respostaDosGastos>;
export type SomaDosGastos = NonNullable<GastosLidos["gastos"]>;

export const respostaDoDiaDeGastos = z.object({
  ...privacidade,
  dia: z.string(),
  /** Vazia também quando os valores estão ocultos. */
  lancamentos: z.array(
    z.object({ id: z.string(), descricao: z.string(), categoria: categoriaDeGasto, valor: soma }),
  ),
});
export type DiaDeGastosLido = z.infer<typeof respostaDoDiaDeGastos>;

// Orçamento e metas (MC19-02).

/** Os limites vão inteiros, num comando só: é o que faz a cópia do mês anterior ser uma gravação. */
const limites = z.partialRecord(z.enum(CATEGORIAS), centavos);
export const orcamentoNovo = z.object({ month: mes, limits: limites });
export const orcamentoEditado = z.object({ limits: limites });
export const metaNova = z.object({
  name: z.string().trim().min(1).max(TAMANHO_DO_NOME_DA_META),
  target_cents: centavos,
  due_on: dia,
});
export const metaEditada = metaNova.partial();
export const aporteNovo = z.object({
  goal_id: z.uuid(),
  amount_cents: centavos,
  contributed_on: dia,
});

const limitesLidos = z.partialRecord(z.enum(CATEGORIAS), soma);
export const respostaDoOrcamento = z.object({
  ...privacidade,
  hoje: z.string(),
  fuso: z.string(),
  mes: z.string(),
  /** Nulo: oculto. Não sai limite, gasto, barra nem porcentagem. */
  orcamento: z
    .object({
      /** Nulo: o mês ainda não tem orçamento gravado. */
      registro: z.object({ id: z.string(), version: z.number().int() }).nullable(),
      limites: limitesLidos,
      /** Os do mês anterior, para conferir antes de copiar. */
      anterior: limitesLidos,
      limite: soma,
      gasto: soma,
      porcentagem: z.number().int().nullable(),
      linhas: z.array(
        z.object({
          categoria: categoriaDeGasto,
          gasto: soma,
          limite: soma.nullable(),
          porcentagem: z.number().int().nullable(),
        }),
      ),
    })
    .nullable(),
});
export type OrcamentoLido = z.infer<typeof respostaDoOrcamento>;
export type MesDoOrcamento = NonNullable<OrcamentoLido["orcamento"]>;

export const respostaDasMetas = z.object({
  ...privacidade,
  hoje: z.string(),
  /** Vazia também quando os valores estão ocultos. */
  metas: z.array(
    z.object({
      id: z.string(),
      version: z.number().int(),
      nome: z.string(),
      alvo: soma,
      prazo: z.string(),
      separado: soma,
      porcentagem: z.number().int(),
      aportes: z.array(
        z.object({ id: z.string(), version: z.number().int(), valor: soma, dia: z.string() }),
      ),
    }),
  ),
});
export type MetasLidas = z.infer<typeof respostaDasMetas>;
export type MetaLida = MetasLidas["metas"][number];

// Cartão, parcelas e fatura (MC19-03).

const diaDoCartao = z.number().int().min(1).max(31);
export const cartaoNovo = z.object({
  name: z.string().trim().min(1).max(TAMANHO_DO_NOME_DO_CARTAO),
  closing_day: diaDoCartao,
  due_day: diaDoCartao,
});
export const cartaoEditado = cartaoNovo.partial();
export const compraNova = z.object({
  card_id: z.uuid(),
  description: nome,
  category: z.enum(CATEGORIAS),
  amount_cents: centavos,
  installments: z.number().int().min(1).max(PARCELAS_NO_MAXIMO),
  bought_on: dia,
});
/** Estorno e juros vão com o valor positivo. O ajuste pode ser para mais ou para menos. */
export const itemNovo = z.object({
  card_id: z.uuid(),
  kind: z.enum(["estorno", "juros", "ajuste"]),
  description: nome,
  category: z.enum(CATEGORIAS_DE_GASTO),
  amount_cents: z.number().int().min(-VALOR_MAXIMO).max(VALOR_MAXIMO),
  invoice_month: mes,
});
/**
 * `ledger_id` liga a um lançamento que já existe. `open_cents` é o total em aberto que a pessoa
 * via; só falta com os valores ocultos.
 */
export const pagamentoDaFatura = z.object({
  card_id: z.uuid(),
  amount_cents: centavos,
  paid_on: dia,
  account_id: contaBancaria,
  ledger_id: z.uuid().nullable(),
  open_cents: z.number().int().positive().optional(),
});
export const pagamentoDaFaturaDesfeito = z.object({ undone: z.literal(true) });
export const cartaoPedido = z.object({ id: z.uuid() });

const valorPorCategoria = z.object({ categoria: z.enum(CATEGORIAS_DE_GASTO), valor: soma });
const identidadeDoCartao = z.object({
  id: z.string(),
  version: z.number().int(),
  nome: z.string(),
  fechamento: z.number().int(),
  vencimento: z.number().int(),
});
export const respostaDosCartoes = z.object({
  ...privacidade,
  hoje: z.string(),
  temContasBancarias: z.boolean(),
  cartoes: z.array(
    identidadeDoCartao.extend({
      /** A próxima a vencer com algo em aberto; `vencidas` é o que ficou de antes dela. */
      proxima: z
        .object({ mes: z.string(), vence: z.string(), aberto: quantia, vencidas: quantia })
        .nullable(),
      /** Crédito para a próxima fatura. */
      credito: quantia,
    }),
  ),
  /** Só o que falta pagar da próxima de cada cartão, com as vencidas. */
  faltaPagar: quantia,
  /** Nulo: oculto, ou sem conta bancária. */
  saldoApos: quantia,
});
export type CartoesLidos = z.infer<typeof respostaDosCartoes>;
export type CartaoLido = CartoesLidos["cartoes"][number];

export const respostaDasFaturas = z
  .object({
    ...privacidade,
    hoje: z.string(),
    cartao: identidadeDoCartao,
    totalAberto: quantia,
    faturas: z.array(
      z.object({
        mes: z.string(),
        fecha: z.string(),
        vence: z.string(),
        situacao: z.enum(SITUACOES_DA_FATURA),
        total: quantia,
        pago: quantia,
        aberto: quantia,
        credito: quantia,
        /** Por categoria, para a prévia do pagamento. Vazio com os valores ocultos. */
        abertos: z.array(valorPorCategoria),
        itens: z.array(
          z.object({
            id: z.string(),
            version: z.number().int(),
            tipo: z.enum(TIPOS_DE_ITEM),
            descricao: z.string(),
            categoria: z.enum(CATEGORIAS_DE_GASTO),
            valor: quantia,
            /** Na parcela, o dia da compra; nos outros, o do lançamento. */
            dia: z.string(),
            parcela: z.number().int().nullable(),
            parcelas: z.number().int().nullable(),
            compra: z.object({ id: z.string(), version: z.number().int() }).nullable(),
          }),
        ),
        pagamentos: z.array(
          z.object({ id: z.string(), version: z.number().int(), dia: z.string(), valor: quantia }),
        ),
      }),
    ),
    contasBancarias: z.array(z.object({ id: z.string(), nome: z.string() })),
    /** Saídas já registradas que ainda não são pagamento de nada. */
    lancamentos: z.array(
      z.object({ id: z.string(), descricao: z.string(), dia: z.string(), valor: quantia }),
    ),
  })
  .nullable();
export type FaturasLidas = NonNullable<z.infer<typeof respostaDasFaturas>>;
export type FaturaLida = FaturasLidas["faturas"][number];

// Excluídas de Finanças no app do Mac: ficam até a pessoa esvaziar. Restaurar usa os comandos
// `restaurar*` de cada tipo; esvaziar é `esvaziarFinancasExcluidas`, sem campos.

export const TIPOS_EXCLUIDOS_DE_FINANCAS = [
  "contaAPagar",
  "lancamento",
  "compra",
  "itemDaFatura",
  "meta",
  "aporte",
] as const;
export type TipoExcluidoDeFinancas = (typeof TIPOS_EXCLUIDOS_DE_FINANCAS)[number];

/** A consulta é `financasExcluidas`, sem entrada. As mais recentes vêm primeiro. */
export const respostaDasFinancasExcluidas = z.object({
  itens: z.array(
    z.object({
      tipo: z.enum(TIPOS_EXCLUIDOS_DE_FINANCAS),
      id: z.string(),
      nome: z.string(),
      version: z.number().int(),
      /** Nulo: os valores estão ocultos. */
      valor: z.number().int().nullable(),
      data: z.iso.date().nullable(),
    }),
  ),
});
export type FinancasExcluidas = z.infer<typeof respostaDasFinancasExcluidas>;
