import type { Id } from "@app/base/identificadores";
import type { Comando } from "@app/servidor/modulo";
import { desligarDrive } from "../contrato.ts";
import { apagarPedido } from "./autorizacao.ts";
import { travarTrabalhos } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import {
  CONSULTAR_DRIVE,
  CONSULTAR_DRIVE_AMPLO,
  GOOGLE,
  SELETOR_DRIVE,
} from "./google-constantes.ts";
import { gravarConexao, lerConexao, travarContas } from "./linhas.ts";

/** Desligar localmente invalida chamadas em voo sem revogar a Agenda no Google. */
export const comandoDesligarDrive = (fontes: FontesDoModulo): Comando => ({
  operacao: "editar",
  soNoAplicativo: true,
  campos: desligarDrive,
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
        .where("permission", "=", CONSULTAR_DRIVE)
        .where("granted", "=", true)
        .executeTakeFirst();
      if (!permissao) return null;
      return {
        versao: conexao.versao,
        campos: { drive_enabled: permissao.disabled_at === null },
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
        .where("permission", "in", [CONSULTAR_DRIVE, CONSULTAR_DRIVE_AMPLO])
        .execute();
      const pedidos = await contexto.banco
        .selectFrom("connection_requests")
        .select("id")
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("service", "=", SELETOR_DRIVE)
        .where("consumed_at", "is", null)
        .execute();
      for (const pedido of pedidos) await apagarPedido(fontes.segredos, contexto, pedido.id as Id);
      // A autorização já aberta volta sem poder religar o Drive.
      await contexto.banco
        .updateTable("connection_requests")
        .set((e) => ({ finalidade: null, version: e("version", "+", 1) }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("finalidade", "in", ["drive", "drive_amplo"])
        .execute();
      await gravarConexao(contexto, id, { ...conexao, geracao: conexao.geracao + 1 }, canal);
    },
    async inserir() {
      throw new Error("Use a autorização do serviço.");
    },
    async remover() {
      throw new Error("Use a desconexão da conta.");
    },
  },
});
