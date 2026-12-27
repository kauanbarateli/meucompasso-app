/** Comandos, consultas e dados da conta a pagar. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Comando, type ComandoComImpedimento, definirServidor } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  contaBancariaEditada,
  contaBancariaNova,
  contaEditada,
  contaNova,
  lancamentoEditado,
  lancamentoNovo,
  pagamento,
  pagamentoDesfeito,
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
import { entidades, impedimentoDaEdicao, impedimentoDoPagamento } from "./lib/entidades.ts";
import { inventario } from "./lib/inventario.ts";
import { preferencia } from "./lib/privacidade.ts";
import {
  contaBancaria,
  impedimentoDaExclusao,
  impedimentoDoLancamento,
  lancamento,
  lancamentoParaRestaurar,
} from "./lib/razao.ts";
import { tabelas } from "./lib/tabelas.ts";

export { contasParaAvisos } from "./lib/leitura.ts";

const ESCREVER = "financas.escrever";
const LER = "financas.ler";
// Dinheiro e avisos ficam só no aplicativo até o ticket dos agentes (MC26-01).
const ESCRITA = { soNoAplicativo: true, capacidadeDoAplicativo: ESCREVER } as const;
// Nome e valor não vão para recibo, diário, conflito nem diagnóstico.
const sigilosos = ["name", "amount_cents", "initial_cents", "description"] as const;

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
    },
    consultas: { ...consultas, ...consultasDeGastos },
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
              .where("deleted_at", "<", limite),
          )
          .execute();
        await banco
          .deleteFrom("bills")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        await banco
          .deleteFrom("ledger_entries")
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
            created_at: { rotulo: "Criada em", formato: "instante" },
            deleted_at: { rotulo: "Exclusão", formato: "instante" },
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
              valores: { manual: "Lançado por você", conta_a_pagar: "Baixa de conta a pagar" },
            },
            created_at: { rotulo: "Criado em", formato: "instante" },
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
              "created_at",
              "deleted_at",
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
          preferencia: await banco
            .selectFrom("money_preferences")
            .select(["hidden", "changed_at"])
            .where("owner_id", "=", contexto.titular)
            .execute(),
        };
      },
      async excluir(contexto) {
        for (const tabela of [
          "ledger_entries",
          "bank_accounts",
          "money_preferences",
          "bill_payments",
          "bills",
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
