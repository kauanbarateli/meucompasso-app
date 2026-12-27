import type { Comando } from "@app/servidor/modulo";
import { desligarAgenda } from "../contrato.ts";
import { apagarCalendariosDoGoogle } from "./calendarios-google.ts";
import { SINCRONIZAR_EVENTOS } from "./eventos-google.ts";
import { travarTrabalhos } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import {
  ALTERAR_EVENTOS,
  CONSULTAR_CALENDARIOS,
  CONSULTAR_EVENTOS,
  GOOGLE,
  LISTAR_CALENDARIOS,
} from "./google-constantes.ts";
import { gravarConexao, lerConexao, travarContas } from "./linhas.ts";

/** Desligar é local: não chama a revogação que encerraria todos os serviços no Google. */
export const comandoDesligarAgenda = (fontes: FontesDoModulo): Comando => ({
  operacao: "editar",
  soNoAplicativo: true,
  campos: desligarAgenda,
  entidade: {
    tipo: "conexao",
    async ler(contexto, id) {
      await travarContas(contexto);
      await travarTrabalhos(contexto, id);
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao || conexao.servico !== GOOGLE || conexao.situacao === "desconectada")
        return null;
      const permissao = await contexto.banco
        .selectFrom("connection_permissions")
        .select("disabled_at")
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("permission", "in", [CONSULTAR_CALENDARIOS, CONSULTAR_EVENTOS, ALTERAR_EVENTOS])
        .where("granted", "=", true)
        .execute();
      if (!permissao.length) return null;
      return {
        versao: conexao.versao,
        campos: { agenda_enabled: permissao.some((linha) => linha.disabled_at === null) },
        alteradoEm: conexao.alteradaEm,
        canal: conexao.canal,
      };
    },
    async atualizar(contexto, id, { canal }) {
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao) throw new Error("Conexão não encontrada.");
      await contexto.banco
        .updateTable("connection_permissions")
        .set({ disabled_at: contexto.agora })
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("permission", "in", [CONSULTAR_CALENDARIOS, CONSULTAR_EVENTOS, ALTERAR_EVENTOS])
        .execute();
      // Um consentimento de escrita já aberto não pode religar a Agenda depois de desligada.
      await contexto.banco
        .updateTable("connection_requests")
        .set((e) => ({ finalidade: null, version: e("version", "+", 1) }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("finalidade", "=", "agenda_editar")
        .execute();
      await fontes.provedores.get(GOOGLE)?.apagarConteudo?.(contexto, {
        conexao: id,
        permissoes: [CONSULTAR_EVENTOS, ALTERAR_EVENTOS],
      });
      await contexto.banco
        .updateTable("jobs")
        .set((e) => ({
          status: "canceled",
          finished_at: contexto.agora,
          lease_until: null,
          version: e("version", "+", 1),
        }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("kind", "=", "conexoes")
        .where("entity_type", "=", LISTAR_CALENDARIOS)
        .where("status", "in", ["pending", "running"])
        .execute();
      await contexto.banco
        .updateTable("jobs")
        .set((e) => ({
          status: "canceled",
          finished_at: contexto.agora,
          lease_until: null,
          version: e("version", "+", 1),
        }))
        .where("owner_id", "=", contexto.titular)
        .where("kind", "=", "conexoes")
        .where("entity_type", "=", SINCRONIZAR_EVENTOS)
        .where(
          "connection_id",
          "in",
          contexto.banco
            .selectFrom("google_calendars")
            .select("id")
            .where("owner_id", "=", contexto.titular)
            .where("connection_id", "=", id),
        )
        .where("status", "in", ["pending", "running"])
        .execute();
      await apagarCalendariosDoGoogle(contexto, id);
      await gravarConexao(
        contexto,
        id,
        { ...conexao, geracao: conexao.geracao + 1, atualizadaEm: null },
        canal,
      );
    },
    async inserir() {
      throw new Error("Use a autorização do serviço.");
    },
    async remover() {
      throw new Error("Use a desconexão da conta.");
    },
  },
});
