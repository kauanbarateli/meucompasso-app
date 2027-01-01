/**
 * Como o caminho de comandos lê e grava o fuso da conta. A conta é o próprio titular: para ele,
 * qualquer outro identificador não existe.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { tabelas } from "./tabelas.ts";

export async function linhaDaConta({ banco, titular }: Contexto) {
  return tabelas(banco)
    .selectFrom("accounts")
    .select([
      "version",
      "timezone",
      "declined_timezones",
      "created_at",
      "changed_at",
      "changed_channel",
    ])
    .where("owner_id", "=", titular)
    .executeTakeFirst();
}

const SO_NO_CADASTRO = "A conta nasce no cadastro e sai pela exclusão, e não por comando.";

export const conta: Entidade = {
  tipo: "conta",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await linhaDaConta(contexto);
    if (!linha) return null;
    return {
      versao: linha.version,
      // A recusa é um pedido, e não um valor que alguém vê: o campo está sempre vazio.
      campos: { timezone: linha.timezone, declined_timezone: null },
      alteradoEm: instante(new Date(linha.changed_at ?? linha.created_at).toISOString()),
      canal: linha.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error(SO_NO_CADASTRO);
  },
  async atualizar(contexto, _id, { versao, campos, agora, canal }) {
    const { timezone, declined_timezone: recusado } = campos as {
      timezone?: string;
      declined_timezone?: string;
    };
    await tabelas(contexto.banco)
      .updateTable("accounts")
      .set({
        version: versao,
        changed_at: agora,
        changed_channel: canal,
        ...(timezone && { timezone }),
        // Recusar de novo não repete o nome na lista.
        ...(recusado && {
          declined_timezones: sql<
            string[]
          >`array_append(array_remove(declined_timezones, ${recusado}), ${recusado})`,
        }),
      })
      .where("owner_id", "=", contexto.titular)
      .execute();
  },
  async remover() {
    throw new Error(SO_NO_CADASTRO);
  },
};
