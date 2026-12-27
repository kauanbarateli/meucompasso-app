/** Comandos, consultas e dados da conta a pagar. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Comando, type ComandoComImpedimento, definirServidor } from "@app/servidor/modulo";
import { sql } from "kysely";
import { contaEditada, contaNova, pagamento, pagamentoDesfeito, restauracao } from "./contrato.ts";
import { DIAS_PARA_DESFAZER_EXCLUSAO } from "./dominio.ts";
import { consultas } from "./lib/consultas.ts";
import { entidades, impedimentoDoPagamento } from "./lib/entidades.ts";
import { inventario } from "./lib/inventario.ts";
import { tabelas } from "./lib/tabelas.ts";

export { contasParaAvisos } from "./lib/leitura.ts";

const ESCREVER = "financas.escrever";
const LER = "financas.ler";
// Nome e valor não vão para recibo, diário, conflito nem diagnóstico.
const sigilosos = ["name", "amount_cents"] as const;

export function criarFinancasNoServidor({ ids }: { ids: GeradorDeIds }) {
  const { conta, paraRestaurar } = entidades(ids);
  const naConta = (
    operacao: "criar" | "editar",
    campos: NonNullable<Comando["campos"]>,
  ): Comando => ({ operacao, entidade: conta, capacidade: ESCREVER, campos, sigilosos });
  const pagarConta: ComandoComImpedimento = {
    ...naConta("editar", pagamento),
    impedimento: impedimentoDoPagamento,
  };

  return definirServidor({
    id: "financas",
    inventario,
    rotulosDeCapacidade: {
      [LER]: "Ver contas a pagar",
      [ESCREVER]: "Criar, pagar e excluir contas a pagar",
    },
    comandos: {
      criarContaAPagar: naConta("criar", contaNova),
      editarContaAPagar: naConta("editar", contaEditada),
      pagarConta,
      desfazerPagamento: naConta("editar", pagamentoDesfeito),
      excluirContaAPagar: { operacao: "excluir", entidade: conta, capacidade: ESCREVER },
      restaurarContaAPagar: {
        operacao: "editar",
        entidade: paraRestaurar,
        capacidade: ESCREVER,
        campos: restauracao,
      },
    },
    consultas,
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
        };
      },
      async excluir(contexto) {
        for (const tabela of ["bill_payments", "bills"] as const) {
          await tabelas(contexto)
            .deleteFrom(tabela)
            .where("owner_id", "=", contexto.titular)
            .execute();
        }
      },
    },
  });
}
