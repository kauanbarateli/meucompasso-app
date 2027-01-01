import type { Comando } from "@app/servidor/modulo";
import { desligarEnvioDoGmail, desligarGmail } from "../contrato.ts";
import { GOOGLE } from "./google-constantes.ts";
import { gravarConexao, lerConexao, travarContas } from "./linhas.ts";

/**
 * A escolha é local; revogar no Google derrubaria também a Agenda. A primeira permissão é a que
 * tem de estar concedida; todas as da lista deixam de valer juntas.
 */
function desligamento(
  campo: "gmail_enabled" | "gmail_send_enabled",
  campos: NonNullable<Comando["campos"]>,
  permissoes: readonly [string, ...string[]],
  finalidades: readonly ("gmail" | "gmail_envio")[],
): Comando {
  return {
    operacao: "editar",
    soNoAplicativo: true,
    campos,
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
          .where("permission", "=", permissoes[0])
          .where("granted", "=", true)
          .executeTakeFirst();
        if (!permissao) return null;
        return {
          versao: conexao.versao,
          campos: { [campo]: permissao.disabled_at === null },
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
          .where("permission", "in", [...permissoes])
          .execute();
        // Um pedido de autorização em aberto não pode religar o que acabou de ser desligado.
        await contexto.banco
          .updateTable("connection_requests")
          .set((e) => ({ finalidade: null, version: e("version", "+", 1) }))
          .where("owner_id", "=", contexto.titular)
          .where("connection_id", "=", id)
          .where("finalidade", "in", [...finalidades])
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
}

/** Quem desliga o Gmail não espera que o app siga enviando por ele. */
export const comandoDesligarGmail = desligamento(
  "gmail_enabled",
  desligarGmail,
  ["consultar_gmail", "enviar_gmail"],
  ["gmail", "gmail_envio"],
);

export const comandoDesligarEnvioDoGmail = desligamento(
  "gmail_send_enabled",
  desligarEnvioDoGmail,
  ["enviar_gmail"],
  ["gmail_envio"],
);
