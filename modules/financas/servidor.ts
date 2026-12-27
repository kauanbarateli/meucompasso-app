/** Comandos, consultas e dados da conta a pagar. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import {
  type Comando,
  type ComandoComImpedimento,
  type Contexto,
  definirServidor,
  SEM_PENDENCIAS,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  aporteNovo,
  cartaoEditado,
  cartaoNovo,
  compraNova,
  contaBancariaEditada,
  contaBancariaNova,
  contaEditada,
  contaNova,
  extratoImportado,
  extratoRevertido,
  itemNovo,
  lancamentoEditado,
  lancamentoNovo,
  metaEditada,
  metaNova,
  ocorrenciaAcertada,
  ocorrenciaGerada,
  orcamentoEditado,
  orcamentoNovo,
  pagamento,
  pagamentoDaFatura,
  pagamentoDaFaturaDesfeito,
  pagamentoDesfeito,
  repeticaoDividida,
  repeticaoMudada,
  repeticaoNova,
  restauracao,
  valoresOcultos,
} from "./contrato.ts";
import {
  CATEGORIAS,
  CATEGORIAS_DE_GASTO,
  DIAS_PARA_DESFAZER_EXCLUSAO,
  MOVIMENTOS,
  ROTULOS_DAS_CATEGORIAS,
  ROTULOS_DOS_GASTOS,
  ROTULOS_DOS_TIPOS_DE_CONTA,
  ROTULOS_DOS_TIPOS_DE_ITEM,
  TIPOS_DE_CONTA,
  TIPOS_DE_ITEM,
} from "./dominio.ts";
import { registrarPagamentoProposto } from "./lib/acoes-propostas.ts";
import { lancamentosNaBusca } from "./lib/busca.ts";
import {
  cartao,
  entidadesDoCartao,
  impedimentoDaExclusaoDaCompra,
  impedimentoDaExclusaoDoItem,
  impedimentoDoCartaoCitado,
  impedimentoDoPagamentoDaFatura,
  pagamentoDeFatura,
} from "./lib/cartao.ts";
import { consultas } from "./lib/consultas.ts";
import { consultasDeCartao } from "./lib/consultas-de-cartao.ts";
import { consultasDeGastos } from "./lib/consultas-de-gastos.ts";
import { consultasDeOrcamento } from "./lib/consultas-de-orcamento.ts";
import { entidades, impedimentoDaEdicao, impedimentoDoPagamento } from "./lib/entidades.ts";
import {
  aporte,
  aporteParaRestaurar,
  impedimentoDoAporte,
  impedimentoDoOrcamentoNovo,
  meta,
  metaParaRestaurar,
  orcamento,
} from "./lib/entidades-de-orcamento.ts";
import {
  CORPO_DO_EXTRATO,
  importacaoDeExtrato,
  importacoesDaConta,
  TIPO_DO_LOTE,
} from "./lib/importacao-de-extrato.ts";
import { inventario } from "./lib/inventario.ts";
import { preferencia } from "./lib/privacidade.ts";
import {
  contaBancaria,
  contaMudadaPeloLancamento,
  impedimentoDaExclusao,
  impedimentoDoLancamento,
  lancamento,
  lancamentoParaRestaurar,
} from "./lib/razao.ts";
import { FREQUENCIAS, ROTULOS_DAS_FREQUENCIAS } from "./lib/repeticao.ts";
import {
  impedimentoDaDivisao,
  impedimentoDaGeracao,
  ocorrencia,
  retomarRepeticoes,
  serie,
  serieDividida,
  TIPO_DA_SERIE,
  trabalhoDaRepeticao,
} from "./lib/serie.ts";
import { tabelas } from "./lib/tabelas.ts";

export { conferirLinhasDoExtrato } from "./lib/conferencia-de-extrato.ts";
export { contasParaAvisos } from "./lib/leitura.ts";

/** Confere a conta na mesma transação da reserva, sem devolver nome nem valor. */
export async function contaAPagarAindaAvisa(
  consultar: (
    consulta: string,
    parametros: readonly unknown[],
  ) => Promise<{ rows: { ativa: boolean }[] }>,
  titular: string,
  item: string,
  marca: string,
): Promise<boolean> {
  const { rows } = await consultar(
    `SELECT EXISTS (
      SELECT 1 FROM bills b WHERE b.owner_id = $1 AND b.id = $2 AND b.deleted_at IS NULL
        AND b.direction = 'pagar' AND b.alert_time IS NOT NULL
        AND to_char(b.due_on, 'YYYY-MM-DD') || 'T' || b.alert_time || '|na_hora' = $3
        AND NOT EXISTS (SELECT 1 FROM bill_payments p WHERE p.owner_id = b.owner_id AND p.bill_id = b.id AND p.undone_at IS NULL)
    ) AS ativa`,
    [titular, item, marca],
  );
  return rows[0]?.ativa === true;
}

/** O nome de cada conta que ainda existe, para quem guarda só o identificador dela. */
export async function lerTitulosDeContas(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlyMap<Id, string>> {
  const linhas = await tabelas(contexto)
    .selectFrom("bills")
    .select(["id", "name"])
    .where("owner_id", "=", contexto.titular)
    .where("id", "in", ids)
    .where("deleted_at", "is", null)
    .execute();
  return new Map(linhas.map((linha) => [linha.id as Id, linha.name]));
}

const ESCREVER = "financas.escrever";
const LER = "financas.ler";
// Dinheiro e avisos ficam só no aplicativo até o ticket dos agentes (MC26-01).
const ESCRITA = { soNoAplicativo: true, capacidadeDoAplicativo: ESCREVER } as const;
// Nome e valor não vão para recibo, diário, conflito nem diagnóstico.
const sigilosos = [
  "name",
  "amount_cents",
  "initial_cents",
  "description",
  "limits",
  "target_cents",
] as const;

export function criarFinancasNoServidor({ ids }: { ids: GeradorDeIds }) {
  const { conta, paraRestaurar } = entidades(ids);
  const naConta = (
    operacao: "criar" | "editar",
    campos: NonNullable<Comando["campos"]>,
  ): Comando => ({ operacao, entidade: conta, ...ESCRITA, campos, sigilosos });
  const editarContaAPagar: ComandoComImpedimento = {
    ...naConta("editar", contaEditada),
    acaoUtil: true,
    impedimento: impedimentoDaEdicao,
  };
  const pagarConta: ComandoComImpedimento = {
    ...naConta("editar", pagamento),
    acaoUtil: true,
    // A proposta confirmada do assistente dá a baixa por este mesmo comando.
    podeSerJunto: true,
    impedimento: impedimentoDoPagamento,
    // Outro aparelho pode ter acabado de registrar exatamente a mesma baixa.
    jaCumprido: (atual, campos) =>
      atual.campos.paid_on !== null &&
      atual.campos.paid_on === campos.paid_on &&
      ["amount_cents", "account_id", "category"].every(
        (nome) => campos[nome] === undefined || campos[nome] === atual.campos[nome],
      ),
    // Sem o valor visto (oculto), a baixa só vale sobre a conta como ela estava na tela.
    exigeVersaoVista: (campos) => campos.amount_cents === undefined,
  };

  // O desfazer se refere à baixa que a pessoa viu, não a outra feita depois no mesmo dia.
  const desfazerPagamento: ComandoComImpedimento = {
    ...naConta("editar", pagamentoDesfeito),
    semJuncao: true,
  };

  const noLancamento = (
    operacao: "criar" | "editar",
    campos: NonNullable<Comando["campos"]>,
  ): ComandoComImpedimento => ({
    operacao,
    entidade: lancamento,
    ...ESCRITA,
    campos,
    sigilosos,
    impedimento: impedimentoDoLancamento,
  });
  const editarLancamento: ComandoComImpedimento = {
    ...noLancamento("editar", lancamentoEditado),
    acaoUtil: true,
    tambemMudam: contaMudadaPeloLancamento,
  };
  const excluirLancamento: ComandoComImpedimento = {
    operacao: "excluir",
    entidade: lancamento,
    ...ESCRITA,
    impedimento: impedimentoDaExclusao,
  };
  const naBancaria = (
    operacao: "criar" | "editar",
    campos: NonNullable<Comando["campos"]>,
  ): Comando => ({ operacao, entidade: contaBancaria, ...ESCRITA, campos, sigilosos });

  const naRepeticao = { ...ESCRITA, sigilosos };
  const criarRepeticao: Comando = {
    operacao: "criar",
    acaoUtil: true,
    entidade: serie,
    ...naRepeticao,
    campos: repeticaoNova,
    regra: (dados) => {
      const { starts_on, until_on } = dados as { starts_on: string; until_on: string | null };
      return until_on && until_on < starts_on
        ? "A repetição precisa acabar depois de começar."
        : null;
    },
  };
  const dividirRepeticao: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: serieDividida,
    ...naRepeticao,
    campos: repeticaoDividida,
    impedimento: impedimentoDaDivisao,
  };
  const gerarOcorrencia: ComandoComImpedimento = {
    operacao: "criar",
    entidade: ocorrencia,
    ...ESCRITA,
    campos: ocorrenciaGerada,
    impedimento: impedimentoDaGeracao,
  };
  const criarOrcamento: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: orcamento,
    ...ESCRITA,
    campos: orcamentoNovo,
    sigilosos,
    impedimento: impedimentoDoOrcamentoNovo,
  };
  const registrarAporte: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: aporte,
    ...ESCRITA,
    campos: aporteNovo,
    sigilosos,
    impedimento: impedimentoDoAporte,
  };
  const restaurar = (entidade: typeof meta): Comando => ({
    operacao: "editar",
    entidade,
    ...ESCRITA,
    campos: restauracao,
  });

  const doCartao = entidadesDoCartao(ids);
  const noCartao = { ...ESCRITA, sigilosos: [...sigilosos, "open_cents"] };
  const criarCompra: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: doCartao.compra,
    ...noCartao,
    campos: compraNova,
    impedimento: impedimentoDoCartaoCitado,
    regra: (dados) => {
      const { amount_cents, installments } = dados as {
        amount_cents: number;
        installments: number;
      };
      return amount_cents < installments ? "Cada parcela precisa de pelo menos um centavo." : null;
    },
  };
  const lancarNaFatura: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: doCartao.item,
    ...noCartao,
    campos: itemNovo,
    impedimento: impedimentoDoCartaoCitado,
    regra: (dados) => {
      const { kind, category, amount_cents } = dados as {
        kind: string;
        category: string;
        amount_cents: number;
      };
      if (!amount_cents || (kind !== "ajuste" && amount_cents < 0)) return "Informe o valor.";
      return (kind === "juros") === (category === "juros")
        ? null
        : "A categoria Juros é dos juros, e só deles.";
    },
  };
  const excluirCompra: ComandoComImpedimento = {
    operacao: "excluir",
    entidade: doCartao.compra,
    ...ESCRITA,
    impedimento: impedimentoDaExclusaoDaCompra,
  };
  const excluirItemDaFatura: ComandoComImpedimento = {
    operacao: "excluir",
    entidade: doCartao.item,
    ...ESCRITA,
    impedimento: impedimentoDaExclusaoDoItem,
  };
  const pagarFatura: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: pagamentoDeFatura,
    ...noCartao,
    campos: pagamentoDaFatura,
    impedimento: impedimentoDoPagamentoDaFatura,
  };

  const doExtrato = importacaoDeExtrato(ids);
  // O arquivo e as escolhas não vão para recibo, diário, conflito nem diagnóstico.
  const importarExtrato: ComandoComImpedimento = {
    operacao: "criar",
    acaoUtil: true,
    entidade: doExtrato.lote,
    ...ESCRITA,
    campos: extratoImportado,
    sigilosos: ["content", "mapping", "choices"],
    corpoMaximo: CORPO_DO_EXTRATO,
    corpoPeloNome: true,
    conferirAntes: doExtrato.conferirAntes,
    impedimento: doExtrato.impedimento,
    efeitosDepoisDeGravar: doExtrato.efeitos,
  };
  const reverterExtrato: ComandoComImpedimento = {
    operacao: "editar",
    entidade: doExtrato.lote,
    ...ESCRITA,
    campos: extratoRevertido,
    // O segundo aparelho ouve que já foi.
    jaCumprido: (atual) => atual.campos.reverted === true,
    efeitosDepoisDeGravar: doExtrato.efeitos,
  };

  return definirServidor({
    id: "financas",
    busca: {
      fontes: [lancamentosNaBusca],
      recusados: [
        {
          tipo: "extrato_ofx",
          motivo: "A prévia é temporária e contém identificadores bancários e valores.",
        },
        {
          tipo: TIPO_DO_LOTE,
          motivo: "É o registro de uma importação; o que se procura são os lançamentos.",
        },
      ],
    },
    desativacao: {
      desativavel: true,
      para: {
        conexoes: [],
        avisos: ["Avisos de contas a pagar, no app e por e-mail"],
        trabalhos: ["Geração das contas que se repetem"],
      },
      pausar: SEM_PENDENCIAS,
      retomar: (contexto) => retomarRepeticoes(contexto, ids),
    },
    inventario,
    acoes: [registrarPagamentoProposto],
    rotulosDeCapacidade: {
      [LER]: "Ver finanças",
      [ESCREVER]: "Lançar, pagar e alterar as finanças",
    },
    comandos: {
      // A captura o leva junto ao virar conta a pagar.
      criarContaAPagar: { ...naConta("criar", contaNova), acaoUtil: true, podeSerJunto: true },
      editarContaAPagar,
      pagarConta,
      desfazerPagamento,
      excluirContaAPagar: { operacao: "excluir", entidade: conta, ...ESCRITA },
      restaurarContaAPagar: {
        operacao: "editar",
        entidade: paraRestaurar,
        ...ESCRITA,
        campos: restauracao,
      },
      mudarValoresOcultos: {
        operacao: "editar",
        entidade: preferencia,
        ...ESCRITA,
        campos: valoresOcultos,
      },
      criarRepeticao,
      mudarRepeticao: {
        acaoUtil: true,
        operacao: "editar",
        entidade: serie,
        ...naRepeticao,
        campos: repeticaoMudada,
      },
      dividirRepeticao,
      gerarOcorrencia,
      acertarOcorrencia: {
        operacao: "editar",
        entidade: ocorrencia,
        ...ESCRITA,
        campos: ocorrenciaAcertada,
      },
      criarContaBancaria: naBancaria("criar", contaBancariaNova),
      editarContaBancaria: naBancaria("editar", contaBancariaEditada),
      criarLancamento: { ...noLancamento("criar", lancamentoNovo), acaoUtil: true },
      editarLancamento,
      excluirLancamento,
      restaurarLancamento: {
        operacao: "editar",
        entidade: lancamentoParaRestaurar,
        ...ESCRITA,
        campos: restauracao,
      },
      criarOrcamento,
      editarOrcamento: {
        operacao: "editar",
        acaoUtil: true,
        entidade: orcamento,
        ...ESCRITA,
        campos: orcamentoEditado,
        sigilosos,
      },
      criarMeta: {
        operacao: "criar",
        acaoUtil: true,
        entidade: meta,
        ...ESCRITA,
        campos: metaNova,
        sigilosos,
      },
      editarMeta: {
        operacao: "editar",
        entidade: meta,
        ...ESCRITA,
        campos: metaEditada,
        sigilosos,
      },
      excluirMeta: { operacao: "excluir", entidade: meta, ...ESCRITA },
      restaurarMeta: restaurar(metaParaRestaurar),
      registrarAporte,
      excluirAporte: { operacao: "excluir", entidade: aporte, ...ESCRITA },
      restaurarAporte: restaurar(aporteParaRestaurar),
      criarCartao: {
        operacao: "criar",
        acaoUtil: true,
        entidade: cartao,
        ...noCartao,
        campos: cartaoNovo,
      },
      editarCartao: {
        operacao: "editar",
        acaoUtil: true,
        entidade: cartao,
        ...noCartao,
        campos: cartaoEditado,
      },
      criarCompra,
      excluirCompra,
      restaurarCompra: {
        operacao: "editar",
        entidade: doCartao.compraParaRestaurar,
        ...ESCRITA,
        campos: restauracao,
      },
      lancarNaFatura,
      excluirItemDaFatura,
      restaurarItemDaFatura: {
        operacao: "editar",
        entidade: doCartao.itemParaRestaurar,
        ...ESCRITA,
        campos: restauracao,
      },
      pagarFatura,
      importarExtrato,
      reverterExtrato,
      desfazerPagamentoDeFatura: {
        operacao: "editar",
        entidade: pagamentoDeFatura,
        ...ESCRITA,
        campos: pagamentoDaFaturaDesfeito,
      },
    },
    consultas: {
      ...consultas,
      ...consultasDeGastos,
      ...consultasDeOrcamento,
      ...consultasDeCartao,
      importacoesDeExtrato: importacoesDaConta,
    },
    // A regra que muda vira um trabalho, na mesma transação.
    acompanha: [TIPO_DA_SERIE],
    trabalho: trabalhoDaRepeticao(ids),
    excluidos: {
      prazoEmDias: DIAS_PARA_DESFAZER_EXCLUSAO,
      async apagarAnteriores(contexto, limite) {
        const banco = tabelas(contexto);
        await banco
          .deleteFrom("bill_payments")
          .where("owner_id", "=", contexto.titular)
          .where(
            "bill_id",
            "in",
            banco
              .selectFrom("bills")
              .select("id")
              .where("owner_id", "=", contexto.titular)
              .where("deleted_at", "<", limite)
              // A que a regra tirou pode voltar: fica.
              .where("removed_by_series", "=", false),
          )
          .execute();
        await banco
          .deleteFrom("bills")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .where("removed_by_series", "=", false)
          .execute();
        // O pagamento desfeito aponta para o lançamento: sai antes dele.
        await banco
          .deleteFrom("card_payment_parts")
          .where("owner_id", "=", contexto.titular)
          .where(
            "payment_id",
            "in",
            banco
              .selectFrom("card_payments")
              .select("id")
              .where("owner_id", "=", contexto.titular)
              .where("undone_at", "<", limite),
          )
          .execute();
        await banco
          .deleteFrom("card_payments")
          .where("owner_id", "=", contexto.titular)
          .where("undone_at", "<", limite)
          .execute();
        await banco
          .deleteFrom("card_items")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        await banco
          .deleteFrom("card_purchases")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        await banco
          .deleteFrom("ledger_entries")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        // Os aportes saem antes das metas: os excluídos e os de meta que vai embora.
        await banco
          .deleteFrom("goal_contributions")
          .where("owner_id", "=", contexto.titular)
          .where((qual) =>
            qual.or([
              qual("deleted_at", "<", limite),
              qual(
                "goal_id",
                "in",
                qual
                  .selectFrom("savings_goals")
                  .select("id")
                  .where("owner_id", "=", contexto.titular)
                  .where("deleted_at", "<", limite),
              ),
            ]),
          )
          .execute();
        await banco
          .deleteFrom("savings_goals")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
      },
    },
    dadosDaConta: {
      leitura: {
        contas: {
          titulo: "Contas a pagar",
          arquivo: "contas-a-pagar",
          campos: {
            name: { rotulo: "Nome" },
            amount_cents: { rotulo: "Valor em centavos" },
            due_on: { rotulo: "Vencimento", formato: "dia" },
            alert_time: { rotulo: "Hora do aviso" },
            direction: {
              rotulo: "Sentido",
              codigos: ["pagar", "receber"],
              valores: { pagar: "A pagar", receber: "A receber" },
            },
            series_id: { rotulo: "Identificador da repetição" },
            created_at: { rotulo: "Criada em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        repeticoes: {
          titulo: "Contas que se repetem",
          arquivo: "contas-que-se-repetem",
          campos: {
            name: { rotulo: "Nome" },
            amount_cents: { rotulo: "Valor em centavos" },
            direction: {
              rotulo: "Sentido",
              codigos: ["pagar", "receber"],
              valores: { pagar: "A pagar", receber: "A receber" },
            },
            frequency: {
              rotulo: "Frequência",
              codigos: FREQUENCIAS,
              valores: ROTULOS_DAS_FREQUENCIAS,
            },
            starts_on: { rotulo: "Primeiro vencimento", formato: "dia" },
            until_on: { rotulo: "Último dia", formato: "dia" },
            alert_time: { rotulo: "Hora do aviso" },
            paused: { rotulo: "Pausada" },
            created_at: { rotulo: "Criada em", formato: "instante" },
          },
        },
        pagamentos: {
          titulo: "Pagamentos registrados",
          arquivo: "pagamentos-registrados",
          campos: {
            bill_id: { rotulo: "Identificador da conta a pagar" },
            amount_cents: { rotulo: "Valor em centavos" },
            paid_on: { rotulo: "Dia do pagamento", formato: "dia" },
            created_at: { rotulo: "Registrado em", formato: "instante" },
            undone_at: { rotulo: "Desfeito em", formato: "instante" },
          },
        },
        contas_bancarias: {
          titulo: "Contas bancárias",
          arquivo: "contas-bancarias",
          campos: {
            name: { rotulo: "Nome" },
            kind: {
              rotulo: "Tipo",
              codigos: TIPOS_DE_CONTA,
              valores: ROTULOS_DOS_TIPOS_DE_CONTA,
            },
            initial_cents: { rotulo: "Saldo inicial em centavos" },
            created_at: { rotulo: "Criada em", formato: "instante" },
          },
        },
        lancamentos: {
          titulo: "Lançamentos",
          arquivo: "lancamentos",
          campos: {
            kind: {
              rotulo: "Tipo",
              codigos: MOVIMENTOS,
              valores: { entrada: "Entrada", saida: "Saída", transferencia: "Transferência" },
            },
            amount_cents: { rotulo: "Valor em centavos" },
            occurred_on: { rotulo: "Dia", formato: "dia" },
            description: { rotulo: "Descrição", protegerPlanilha: true },
            category: {
              rotulo: "Categoria",
              codigos: CATEGORIAS,
              valores: ROTULOS_DAS_CATEGORIAS,
            },
            account_id: { rotulo: "Identificador da conta bancária" },
            destination_id: { rotulo: "Identificador da conta de destino" },
            origin: {
              rotulo: "Origem",
              codigos: ["manual", "conta_a_pagar"],
              valores: {
                manual: "Lançado por você",
                conta_a_pagar: "Baixa de conta a pagar ou a receber",
              },
            },
            created_at: { rotulo: "Criado em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        orcamentos: {
          titulo: "Orçamentos por mês",
          arquivo: "orcamentos",
          campos: {
            month: { rotulo: "Mês" },
            limits: { rotulo: "Limites por categoria, em centavos" },
            created_at: { rotulo: "Criado em", formato: "instante" },
          },
        },
        metas: {
          titulo: "Metas de economia",
          arquivo: "metas-de-economia",
          campos: {
            name: { rotulo: "Nome" },
            target_cents: { rotulo: "Valor em centavos" },
            due_on: { rotulo: "Prazo", formato: "dia" },
            created_at: { rotulo: "Criada em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        aportes: {
          titulo: "Aportes nas metas",
          arquivo: "aportes",
          campos: {
            goal_id: { rotulo: "Identificador da meta" },
            amount_cents: { rotulo: "Valor em centavos" },
            contributed_on: { rotulo: "Dia", formato: "dia" },
            created_at: { rotulo: "Registrado em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        cartoes: {
          titulo: "Cartões",
          arquivo: "cartoes",
          campos: {
            name: { rotulo: "Nome" },
            closing_day: { rotulo: "Dia do fechamento" },
            due_day: { rotulo: "Dia do vencimento" },
            created_at: { rotulo: "Criado em", formato: "instante" },
          },
        },
        compras_no_cartao: {
          titulo: "Compras no cartão",
          arquivo: "compras-no-cartao",
          campos: {
            card_id: { rotulo: "Identificador do cartão" },
            description: { rotulo: "Descrição", protegerPlanilha: true },
            category: {
              rotulo: "Categoria",
              codigos: CATEGORIAS,
              valores: ROTULOS_DAS_CATEGORIAS,
            },
            amount_cents: { rotulo: "Valor em centavos" },
            installments: { rotulo: "Parcelas" },
            bought_on: { rotulo: "Dia da compra", formato: "dia" },
            created_at: { rotulo: "Registrada em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        itens_de_fatura: {
          titulo: "Itens das faturas",
          arquivo: "itens-das-faturas",
          campos: {
            card_id: { rotulo: "Identificador do cartão" },
            purchase_id: { rotulo: "Identificador da compra" },
            kind: { rotulo: "Tipo", codigos: TIPOS_DE_ITEM, valores: ROTULOS_DOS_TIPOS_DE_ITEM },
            installment: { rotulo: "Parcela" },
            installments: { rotulo: "Parcelas" },
            description: { rotulo: "Descrição", protegerPlanilha: true },
            category: {
              rotulo: "Categoria",
              codigos: CATEGORIAS_DE_GASTO,
              valores: ROTULOS_DOS_GASTOS,
            },
            amount_cents: { rotulo: "Valor em centavos" },
            invoice_month: { rotulo: "Fatura do mês" },
            closes_on: { rotulo: "Fechamento", formato: "dia" },
            due_on: { rotulo: "Vencimento", formato: "dia" },
            occurred_on: { rotulo: "Dia", formato: "dia" },
            created_at: { rotulo: "Registrado em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
          },
        },
        pagamentos_de_fatura: {
          titulo: "Pagamentos de fatura",
          arquivo: "pagamentos-de-fatura",
          campos: {
            card_id: { rotulo: "Identificador do cartão" },
            ledger_id: { rotulo: "Identificador do lançamento" },
            linked: { rotulo: "Lançamento já existia" },
            amount_cents: { rotulo: "Valor em centavos" },
            paid_on: { rotulo: "Dia do pagamento", formato: "dia" },
            created_at: { rotulo: "Registrado em", formato: "instante" },
            undone_at: { rotulo: "Desfeito em", formato: "instante" },
          },
        },
        partes_de_pagamento: {
          titulo: "Partes dos pagamentos de fatura",
          arquivo: "partes-dos-pagamentos-de-fatura",
          campos: {
            payment_id: { rotulo: "Identificador do pagamento" },
            invoice_month: { rotulo: "Fatura do mês" },
            category: {
              rotulo: "Categoria",
              codigos: CATEGORIAS_DE_GASTO,
              valores: ROTULOS_DOS_GASTOS,
            },
            amount_cents: { rotulo: "Valor em centavos" },
          },
        },
        mapas_extrato: {
          titulo: "Formatos dos extratos",
          arquivo: "formatos-dos-extratos",
          campos: {
            account_id: { rotulo: "Conta bancária" },
            mapping: { rotulo: "Formato" },
            ofx_bank_id: { rotulo: "Instituição OFX", protegerPlanilha: true },
            ofx_branch_id: { rotulo: "Agência OFX", protegerPlanilha: true },
            ofx_account_id: { rotulo: "Conta OFX", protegerPlanilha: true },
            changed_at: { rotulo: "Alterado em", formato: "instante" },
          },
        },
        lotes_extrato: {
          titulo: "Lotes de extrato",
          arquivo: "lotes-de-extrato",
          campos: {
            account_id: { rotulo: "Conta bancária" },
            created_at: { rotulo: "Importado em", formato: "instante" },
            reverted_at: { rotulo: "Revertido em", formato: "instante" },
            known_rows: { rotulo: "Linhas já conhecidas" },
            error_rows: { rotulo: "Linhas com erro" },
            ignored_rows: { rotulo: "Linhas ignoradas" },
          },
        },
        linhas_extrato: {
          titulo: "Linhas de extrato",
          arquivo: "linhas-de-extrato",
          campos: {
            batch_id: { rotulo: "Lote" },
            account_id: { rotulo: "Conta bancária" },
            row_number: { rotulo: "Linha" },
            ofx_bank_id: { rotulo: "Instituição OFX", protegerPlanilha: true },
            ofx_branch_id: { rotulo: "Agência OFX", protegerPlanilha: true },
            ofx_account_id: { rotulo: "Conta OFX", protegerPlanilha: true },
            ofx_fitid: { rotulo: "Identificador do lançamento OFX", protegerPlanilha: true },
            occurred_on: { rotulo: "Dia", formato: "dia" },
            description: { rotulo: "Descrição", protegerPlanilha: true },
            amount_cents: { rotulo: "Valor em centavos" },
            occurrence: { rotulo: "Ocorrência" },
            action: { rotulo: "Ação" },
            entry_id: { rotulo: "Lançamento" },
            bill_id: { rotulo: "Conta a pagar" },
            payment_id: { rotulo: "Pagamento" },
            assigned_account: { rotulo: "Deu a conta bancária ao lançamento" },
            kept_reason: { rotulo: "Por que ficou na reversão" },
            reverted_at: { rotulo: "Revertido em", formato: "instante" },
          },
        },
        preferencia: {
          titulo: "Preferência de valores",
          arquivo: "preferencia-de-valores",
          campos: {
            hidden: { rotulo: "Ocultar valores" },
            changed_at: { rotulo: "Alterada em", formato: "instante" },
          },
        },
      },
      async exportar(contexto) {
        const banco = tabelas(contexto);
        return {
          contas: await banco
            .selectFrom("bills")
            .select([
              "id",
              "version",
              "name",
              "amount_cents",
              sql<string>`due_on::text`.as("due_on"),
              "alert_time",
              "direction",
              "series_id",
              "created_at",
              "deleted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          repeticoes: await banco
            .selectFrom("bill_series")
            .select([
              "id",
              "version",
              "name",
              "amount_cents",
              "direction",
              "frequency",
              sql<string>`starts_on::text`.as("starts_on"),
              sql<string | null>`until_on::text`.as("until_on"),
              "alert_time",
              "paused",
              "created_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          pagamentos: await banco
            .selectFrom("bill_payments")
            .select([
              "id",
              "version",
              "bill_id",
              "amount_cents",
              sql<string>`paid_on::text`.as("paid_on"),
              "created_at",
              "undone_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          contas_bancarias: await banco
            .selectFrom("bank_accounts")
            .select(["id", "version", "name", "kind", "initial_cents", "created_at"])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          lancamentos: await banco
            .selectFrom("ledger_entries")
            .select([
              "id",
              "version",
              "kind",
              "amount_cents",
              sql<string>`occurred_on::text`.as("occurred_on"),
              "description",
              "category",
              "account_id",
              "destination_id",
              "origin",
              "created_at",
              "deleted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          orcamentos: await banco
            .selectFrom("budgets")
            .select(["id", "version", "month", "limits", "created_at"])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          metas: await banco
            .selectFrom("savings_goals")
            .select([
              "id",
              "version",
              "name",
              "target_cents",
              sql<string>`due_on::text`.as("due_on"),
              "created_at",
              "deleted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          aportes: await banco
            .selectFrom("goal_contributions")
            .select([
              "id",
              "version",
              "goal_id",
              "amount_cents",
              sql<string>`contributed_on::text`.as("contributed_on"),
              "created_at",
              "deleted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          cartoes: await banco
            .selectFrom("credit_cards")
            .select(["id", "version", "name", "closing_day", "due_day", "created_at"])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          compras_no_cartao: await banco
            .selectFrom("card_purchases")
            .select([
              "id",
              "version",
              "card_id",
              "description",
              "category",
              "amount_cents",
              "installments",
              sql<string>`bought_on::text`.as("bought_on"),
              "created_at",
              "deleted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          itens_de_fatura: await banco
            .selectFrom("card_items")
            .select([
              "id",
              "version",
              "card_id",
              "purchase_id",
              "kind",
              "installment",
              "installments",
              "description",
              "category",
              "amount_cents",
              "invoice_month",
              sql<string>`closes_on::text`.as("closes_on"),
              sql<string>`due_on::text`.as("due_on"),
              sql<string>`occurred_on::text`.as("occurred_on"),
              "created_at",
              "deleted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          pagamentos_de_fatura: await banco
            .selectFrom("card_payments")
            .select([
              "id",
              "version",
              "card_id",
              "ledger_id",
              "linked",
              "amount_cents",
              sql<string>`paid_on::text`.as("paid_on"),
              "created_at",
              "undone_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("id")
            .execute(),
          partes_de_pagamento: await banco
            .selectFrom("card_payment_parts")
            .select([
              "version",
              "payment_id",
              "invoice_month",
              "category",
              sql<number>`amount_cents::float8`.as("amount_cents"),
            ])
            .where("owner_id", "=", contexto.titular)
            .orderBy("payment_id")
            .orderBy("invoice_month")
            .orderBy("category")
            .execute(),
          mapas_extrato: await banco
            .selectFrom("statement_import_maps")
            .select([
              "version",
              "account_id",
              "mapping",
              "ofx_bank_id",
              "ofx_branch_id",
              "ofx_account_id",
              "changed_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .execute(),
          lotes_extrato: await banco
            .selectFrom("statement_import_batches")
            .select([
              "id",
              "version",
              "account_id",
              "created_at",
              "reverted_at",
              "known_rows",
              "error_rows",
              "ignored_rows",
            ])
            .where("owner_id", "=", contexto.titular)
            .execute(),
          linhas_extrato: await banco
            .selectFrom("statement_import_rows")
            .select([
              "version",
              "batch_id",
              "account_id",
              "row_number",
              "ofx_bank_id",
              "ofx_branch_id",
              "ofx_account_id",
              "ofx_fitid",
              sql<string>`occurred_on::text`.as("occurred_on"),
              "description",
              "amount_cents",
              "occurrence",
              "action",
              "entry_id",
              "bill_id",
              "payment_id",
              "assigned_account",
              "kept_reason",
              "reverted_at",
            ])
            .where("owner_id", "=", contexto.titular)
            .execute(),
          preferencia: await banco
            .selectFrom("money_preferences")
            .select(["hidden", "changed_at"])
            .where("owner_id", "=", contexto.titular)
            .execute(),
        };
      },
      async excluirDoTitular(contexto) {
        for (const tabela of [
          "statement_import_rows",
          "statement_import_batches",
          "statement_import_maps",
          "card_payment_parts",
          "card_payments",
          "card_items",
          "card_purchases",
          "credit_cards",
          "goal_contributions",
          "savings_goals",
          "budgets",
          "ledger_entries",
          "bank_accounts",
          "money_preferences",
          "bill_payments",
          "bills",
          "bill_series",
        ] as const) {
          await tabelas(contexto)
            .deleteFrom(tabela)
            .where("owner_id", "=", contexto.titular)
            .execute();
        }
      },
    },
  });
}
