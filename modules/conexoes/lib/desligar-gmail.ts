import type { Comando } from "@app/servidor/modulo";
import { desligarGmail } from "../contrato.ts";
import { GOOGLE } from "./google-constantes.ts";
import { gravarConexao, lerConexao, travarContas } from "./linhas.ts";

/** A escolha é local; revogar no Google derrubaria também a Agenda. */
export const comandoDesligarGmail: Comando = {
  operacao: "editar",
  soNoAplicativo: true,
  campos: desligarGmail,
  entidade: {
    tipo: "conexao",
    async ler(contexto, id) {
      await travarContas(contexto);
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao || conexao.servico !== GOOGLE || conexao.situacao === "desconectada")
        return null;
      const permissao = await contexto.banco
        .selectFrom("connection_permissions")
        .select("disabled_at")
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("permission", "=", "consultar_gmail")
        .where("granted", "=", true)
        .executeTakeFirst();
      if (!permissao) return null;
      return {
        versao: conexao.versao,
        campos: { gmail_enabled: permissao.disabled_at === null },
        alteradoEm: conexao.alteradaEm,
        canal: conexao.canal,
      };
    },
    async atualizar(contexto, id, { canal }) {
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao) throw new Error("Conexão não encontrada.");
      await contexto.banco
        .updateTable("connection_permissions")
        .set((e) => ({ disabled_at: contexto.agora, version: e("version", "+", 1) }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("permission", "=", "consultar_gmail")
        .execute();
      await contexto.banco
        .updateTable("connection_requests")
        .set((e) => ({ finalidade: null, version: e("version", "+", 1) }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("finalidade", "=", "gmail")
        .execute();
      // A permissão é conferida de novo após a leitura; a geração da Agenda não muda.
      await gravarConexao(contexto, id, conexao, canal);
    },
    async inserir() {
      throw new Error("Use a autorização do serviço.");
    },
    async remover() {
      throw new Error("Use a desconexão da conta.");
    },
  },
};
