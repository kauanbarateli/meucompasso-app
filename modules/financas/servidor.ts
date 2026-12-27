/** Comandos, consultas e dados da conta a pagar. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Comando, type ComandoComImpedimento, definirServidor } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  aporteNovo,
  contaBancariaEditada,
  contaBancariaNova,
  contaEditada,
  contaNova,
  lancamentoEditado,
  lancamentoNovo,
  metaEditada,
  metaNova,
  ocorrenciaAcertada,
  ocorrenciaGerada,
  orcamentoEditado,
  orcamentoNovo,
  pagamento,
  pagamentoDesfeito,
  repeticaoDividida,
  repeticaoMudada,
  repeticaoNova,
  restauracao,
  valoresOcultos,
} from "./contrato.ts";
import {
  CATEGORIAS,
  DIAS_PARA_DESFAZER_EXCLUSAO,
  MOVIMENTOS,
  ROTULOS_DAS_CATEGORIAS,
  ROTULOS_DOS_TIPOS_DE_CONTA,
  TIPOS_DE_CONTA,
} from "./dominio.ts";
import { consultas } from "./lib/consultas.ts";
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
import { inventario } from "./lib/inventario.ts";
import { preferencia } from "./lib/privacidade.ts";
import {
  contaBancaria,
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
  serie,
  serieDividida,
  TIPO_DA_SERIE,
  trabalhoDaRepeticao,
} from "./lib/serie.ts";
import { tabelas } from "./lib/tabelas.ts";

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
        AND b.alert_time IS NOT NULL
        AND to_char(b.due_on, 'YYYY-MM-DD') || 'T' || b.alert_time || '|na_hora' = $3
        AND NOT EXISTS (SELECT 1 FROM bill_payments p WHERE p.owner_id = b.owner_id AND p.bill_id = b.id AND p.undone_at IS NULL)
    ) AS ativa`,
    [titular, item, marca],
  );
  return rows[0]?.ativa === true;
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
    impedimento: impedimentoDoPagamento,
    // Sem o valor visto (oculto), a baixa só vale sobre a conta como ela estava na tela.
    exigeVersaoVista: (campos) => campos.amount_cents === undefined,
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
    entidade: orcamento,
    ...ESCRITA,
    campos: orcamentoNovo,
    sigilosos,
    impedimento: impedimentoDoOrcamentoNovo,
  };
  const registrarAporte: ComandoComImpedimento = {
    operacao: "criar",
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

  return definirServidor({
    id: "financas",
    inventario,
    rotulosDeCapacidade: {
      [LER]: "Ver finanças",
      [ESCREVER]: "Lançar, pagar e alterar as finanças",
    },
    comandos: {
      criarContaAPagar: { ...naConta("criar", contaNova), acaoUtil: true },
      editarContaAPagar,
      pagarConta,
      desfazerPagamento: naConta("editar", pagamentoDesfeito),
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
      editarLancamento: { ...noLancamento("editar", lancamentoEditado), acaoUtil: true },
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
        entidade: orcamento,
        ...ESCRITA,
        campos: orcamentoEditado,
        sigilosos,
      },
      criarMeta: { operacao: "criar", entidade: meta, ...ESCRITA, campos: metaNova, sigilosos },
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
    },
    consultas: { ...consultas, ...consultasDeGastos, ...consultasDeOrcamento },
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
            description: { rotulo: "Descrição" },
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
          preferencia: await banco
            .selectFrom("money_preferences")
            .select(["hidden", "changed_at"])
            .where("owner_id", "=", contexto.titular)
            .execute(),
        };
      },
      async excluir(contexto) {
        for (const tabela of [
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
