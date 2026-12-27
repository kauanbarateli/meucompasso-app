/** Como o caminho de comandos lê e grava uma conta a pagar. Pagar é uma edição dela. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import type { Campos, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { DIAS_PARA_DESFAZER_EXCLUSAO, recusaDoPagamento } from "../dominio.ts";
import { contasDoTitular, momento } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

/** O tipo do registro, que os avisos acompanham. "conta" é a de quem usa o produto. */
export const TIPO = "contaapagar";

export function entidades(ids: GeradorDeIds) {
  const conta: Entidade = {
    tipo: TIPO,
    async ler(contexto, id) {
      const [lida] = await contasDoTitular(contexto, { ids: [id] });
      if (!lida) return null;
      const { amount_cents } = await tabelas(contexto)
        .selectFrom("bills")
        .select("amount_cents")
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      return {
        versao: lida.version,
        campos: {
          name: lida.nome,
          amount_cents,
          due_on: lida.vencimento,
          alert_time: lida.horaDoAviso,
          paid_on: lida.pagaEm,
        },
        alteradoEm: momento(lida.alteradaEm),
        canal: lida.canal,
      };
    },
    async inserir(contexto, id, { versao, campos, agora, canal }) {
      const { name, amount_cents, due_on, alert_time } = campos as {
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
          created_at: agora,
          changed_at: agora,
          changed_channel: canal,
        })
        .execute();
    },
    async atualizar(contexto, id, { versao, campos, agora, canal }) {
      const { paid_on, ...dados } = campos as {
        paid_on?: string | null;
        name?: string;
        amount_cents?: number;
        due_on?: string;
        alert_time?: string | null;
      };
      const banco = tabelas(contexto);
      if (paid_on === null) {
        await banco
          .updateTable("bill_payments")
          .set({ undone_at: agora, version: sql<number>`version + 1` })
          .where("owner_id", "=", contexto.titular)
          .where("bill_id", "=", id)
          .where("undone_at", "is", null)
          .execute();
      } else if (paid_on !== undefined) {
        const { amount_cents } = await banco
          .selectFrom("bills")
          .select("amount_cents")
          .where("owner_id", "=", contexto.titular)
          .where("id", "=", id)
          .executeTakeFirstOrThrow();
        await banco
          .insertInto("bill_payments")
          .values({
            owner_id: contexto.titular,
            id: ids.novo(),
            bill_id: id,
            amount_cents,
            paid_on,
            created_at: agora,
          })
          // A mesma baixa que chega de dois lugares grava um pagamento.
          .onConflict((conflito) =>
            conflito.columns(["owner_id", "bill_id"]).where("undone_at", "is", null).doNothing(),
          )
          .execute();
      }
      await banco
        .updateTable("bills")
        .set({ ...dados, version: versao, changed_at: agora, changed_channel: canal })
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
        .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
    },
  };

  return { conta, paraRestaurar };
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
  return conta?.pagaEm && conta.pagaEm !== pagaEm
    ? { code: "ja_paga", message: "Esta conta já está paga." }
    : null;
}
