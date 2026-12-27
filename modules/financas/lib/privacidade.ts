/** A preferência de ocultar valores é da conta: com ela ligada, o serviço não manda número. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Contexto, Entidade } from "@app/servidor/modulo";
import { tabelas } from "./tabelas.ts";

const gravada = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("money_preferences")
    .select(["version", "hidden", "changed_at", "changed_channel"])
    .where("owner_id", "=", contexto.titular)
    .executeTakeFirst();

/** Antes da primeira mudança vale a versão 1, com os valores à vista. */
export async function preferenciaDeValores(contexto: Contexto) {
  const linha = await gravada(contexto);
  return { oculto: linha?.hidden ?? false, versaoDaPreferencia: linha?.version ?? 1 };
}

/** Uma por conta: o identificador é o do próprio titular. */
export const preferencia: Entidade = {
  tipo: "preferencia_de_valores",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await gravada(contexto);
    return {
      versao: linha?.version ?? 1,
      campos: { hidden: linha?.hidden ?? false },
      alteradoEm: linha ? instante(new Date(linha.changed_at).toISOString()) : contexto.agora,
      canal: linha?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("A preferência já existe para toda conta.");
  },
  async atualizar(contexto, _id, { versao, campos, agora, canal }) {
    const { hidden } = campos as { hidden: boolean };
    const valores = { version: versao, hidden, changed_at: agora, changed_channel: canal };
    await tabelas(contexto)
      .insertInto("money_preferences")
      .values({ owner_id: contexto.titular, ...valores })
      .onConflict((conflito) => conflito.column("owner_id").doUpdateSet(valores))
      .execute();
  },
  async remover() {
    throw new Error("A preferência não se exclui.");
  },
};
