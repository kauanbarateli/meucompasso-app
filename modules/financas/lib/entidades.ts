/** Como o caminho de comandos lê e grava uma conta a pagar. Pagar é uma edição dela. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import type { Campos, Canal, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { type Categoria, DIAS_PARA_DESFAZER_EXCLUSAO, recusaDoPagamento } from "../dominio.ts";
import { contasDoTitular, momento } from "./leitura.ts";
import { contaBancariaInexistente } from "./razao.ts";
import { tabelas } from "./tabelas.ts";

/** O tipo do registro, que os avisos acompanham. "conta" é a de quem usa o produto. */
export const TIPO = "contaapagar";

/**
 * A baixa e o lançamento dela nascem juntos. Devolve o que o banco gravou, ou nada quando a conta
 * já tinha uma baixa valendo.
 */
export async function registrarBaixa(
  contexto: Contexto,
  ids: GeradorDeIds,
  contaId: Id,
  baixa: {
    paid_on: string;
    account_id: string | null;
    category: Categoria | null;
    canal: Canal;
  },
) {
  const banco = tabelas(contexto);
  const { agora } = contexto;
  const conta = await banco
    .selectFrom("bills")
    .select(["name", "amount_cents", "direction"])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", contaId)
    .executeTakeFirstOrThrow();
  const pagamento = await banco
    .insertInto("bill_payments")
    .values({
      owner_id: contexto.titular,
      id: ids.novo(),
      bill_id: contaId,
      amount_cents: conta.amount_cents,
      paid_on: baixa.paid_on,
      created_at: agora,
    })
    // A mesma baixa que chega de dois lugares grava um pagamento.
    .onConflict((conflito) =>
      conflito.columns(["owner_id", "bill_id"]).where("undone_at", "is", null).doNothing(),
    )
    .returning(["id", "version"])
    .executeTakeFirst();
  if (!pagamento) return undefined;
  const lancamento = await banco
    .insertInto("ledger_entries")
    .values({
      owner_id: contexto.titular,
      id: pagamento.id,
      // Receber é a mesma baixa, e cria uma entrada.
      kind: conta.direction === "receber" ? "entrada" : "saida",
      amount_cents: conta.amount_cents,
      occurred_on: baixa.paid_on,
      description: conta.name,
      category: baixa.category,
      account_id: baixa.account_id,
      destination_id: null,
      origin: "conta_a_pagar",
      created_at: agora,
      changed_at: agora,
      changed_channel: baixa.canal,
    })
    .returning(["owner_id", "id", "version"])
    .executeTakeFirstOrThrow();
  return { pagamento, lancamento };
}

export function entidades(ids: GeradorDeIds) {
  const conta: Entidade = {
    tipo: TIPO,
    async ler(contexto, id) {
      const [lida] = await contasDoTitular(contexto, { ids: [id] });
      if (!lida) return null;
      return {
        versao: lida.version,
        campos: {
          name: lida.nome,
          amount_cents: lida.valorCadastrado,
          due_on: lida.vencimento,
          alert_time: lida.horaDoAviso,
          paid_on: lida.pagaEm,
          account_id: lida.contaBancaria,
          category: lida.categoria,
        },
        alteradoEm: momento(lida.alteradaEm),
        canal: lida.canal,
      };
    },
    async inserir(contexto, id, { versao, campos, agora, canal }) {
      const { name, amount_cents, due_on, alert_time, direction } = campos as {
        direction?: "pagar" | "receber";
        name: string;
        amount_cents: number;
        due_on: string;
        alert_time: string | null;
      };
      await tabelas(contexto)
        .insertInto("bills")
        .values({
          owner_id: contexto.titular,
          id,
          version: versao,
          name,
          amount_cents,
          due_on,
          alert_time,
          ...(direction && { direction }),
          created_at: agora,
          changed_at: agora,
          changed_channel: canal,
        })
        .execute();
    },
    async atualizar(contexto, id, { versao, campos, agora, canal }) {
      const { paid_on, account_id, category, ...dados } = campos as {
        paid_on?: string | null;
        account_id?: string | null;
        category?: Categoria | null;
        name?: string;
        amount_cents?: number;
        due_on?: string;
        alert_time?: string | null;
      };
      // Na baixa, o valor é só o que a pessoa viu: quem grava valor é a edição.
      if (paid_on !== undefined) delete dados.amount_cents;
      const banco = tabelas(contexto);
      // Baixa e lançamento nascem e se desfazem juntos, nesta transação.
      if (paid_on === null) {
        const desfeito = await banco
          .updateTable("bill_payments")
          .set({ undone_at: agora, version: sql<number>`version + 1` })
          .where("owner_id", "=", contexto.titular)
          .where("bill_id", "=", id)
          .where("undone_at", "is", null)
          .returning("id")
          .executeTakeFirst();
        if (desfeito) {
          await banco
            .updateTable("ledger_entries")
            .set({
              deleted_at: agora,
              version: sql<number>`version + 1`,
              changed_at: agora,
              changed_channel: canal,
            })
            .where("owner_id", "=", contexto.titular)
            .where("id", "=", desfeito.id)
            .execute();
        }
      } else if (paid_on !== undefined) {
        await registrarBaixa(contexto, ids, id, {
          paid_on,
          account_id: account_id ?? null,
          category: category ?? null,
          canal,
        });
      }
      await banco
        .updateTable("bills")
        .set({
          ...dados,
          // Mudada à mão, a repetição não mexe mais nela.
          ...(Object.keys(dados).length > 0 && { adjusted: true }),
          version: versao,
          changed_at: agora,
          changed_channel: canal,
        })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
    },
    async remover(contexto, id) {
      await tabelas(contexto)
        .updateTable("bills")
        .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .execute();
    },
  };

  /** Para o desfazer, enxerga tanto a excluída recente quanto a já restaurada. */
  const paraRestaurar: Entidade = {
    ...conta,
    async ler(contexto, id) {
      const [lida] = await contasDoTitular(contexto, { ids: [id], comExcluidas: true });
      if (!lida) return null;
      const limite = Date.parse(contexto.agora) - DIAS_PARA_DESFAZER_EXCLUSAO * 86_400_000;
      if (lida.excluidaEm && new Date(lida.excluidaEm).getTime() <= limite) return null;
      return {
        versao: lida.version,
        campos: { deleted: lida.excluidaEm !== null },
        alteradoEm: momento(lida.alteradaEm),
        canal: lida.canal,
      };
    },
    async atualizar(contexto, id, { versao, agora, canal }) {
      await tabelas(contexto)
        .updateTable("bills")
        .set({
          deleted_at: null,
          removed_by_series: false,
          version: versao,
          changed_at: agora,
          changed_channel: canal,
        })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      // O lançamento excluído enquanto a conta estava fora leva a baixa junto: ela volta a pagar.
      await tabelas(contexto)
        .updateTable("bill_payments")
        .set({ undone_at: agora, version: sql<number>`version + 1` })
        .where("owner_id", "=", contexto.titular)
        .where("bill_id", "=", id)
        .where("undone_at", "is", null)
        .where(
          "id",
          "in",
          tabelas(contexto)
            .selectFrom("ledger_entries")
            .select("id")
            .where("owner_id", "=", contexto.titular)
            .where("deleted_at", "is not", null),
        )
        .execute();
    },
  };

  return { conta, paraRestaurar };
}

/** Paga, o valor que vale é o do pagamento: mudar o da conta não mudaria nada do que se vê. */
export async function impedimentoDaEdicao(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  if (campos.amount_cents === undefined) return null;
  const [conta] = await contasDoTitular(contexto, { ids: [id] });
  if (!conta?.pagaEm) return null;
  if (conta.sentido === "receber") {
    return {
      code: "valor_ja_recebido",
      message:
        "Este valor já foi recebido. Para mudar, desfaça o recebimento, corrija e registre de novo.",
    };
  }
  return {
    code: "valor_de_conta_paga",
    message:
      "Esta conta já foi paga. Para mudar o valor, desfaça o pagamento, corrija e pague de novo.",
  };
}

/** Pagamento no futuro, ou um segundo dia para o que já foi pago, não entram. */
export async function impedimentoDoPagamento(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const pagaEm = campos.paid_on as DiaCivil;
  const recusa = recusaDoPagamento(pagaEm, diaCivilDe(contexto.agora, contexto.fuso));
  if (recusa) return { code: "pagamento_no_futuro", message: recusa };
  const [conta] = await contasDoTitular(contexto, { ids: [id] });
  if (conta?.pagaEm && conta.pagaEm !== pagaEm) {
    return conta.sentido === "receber"
      ? { code: "ja_recebida", message: "Este valor já está recebido." }
      : { code: "ja_paga", message: "Esta conta já está paga." };
  }
  return contaBancariaInexistente(contexto, [campos.account_id as Id | null | undefined]);
}
