import { CANAIS, parteDaContaPorId } from "@app/servidor/modulo";
import { sql } from "kysely";

export const conexoesNaCopia = parteDaContaPorId(
  "conexoes",
  ({ banco, titular }) =>
    banco
      .selectFrom("connections")
      .select([
        "id",
        "service",
        "external_id",
        "label",
        "status",
        "reason",
        "needs_since",
        "connected_at",
        "updated_at",
        "failed_at",
        "disconnected_at",
        "content_deleted_at",
        "changed_at",
        "changed_channel",
        sql<string[]>`ARRAY(
        SELECT p.permission FROM connection_permissions p
        WHERE p.owner_id = connections.owner_id AND p.connection_id = connections.id
        ORDER BY p.permission
      )`.as("permissions"),
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    data: "connected_at",
    leitura: {
      titulo: "Contas e conexões",
      arquivo: "conexoes",
      campos: {
        service: { rotulo: "Serviço" },
        label: { rotulo: "Conta conectada" },
        external_id: { rotulo: "Identificador no serviço" },
        status: {
          rotulo: "Situação",
          codigos: ["active", "needs_reconnect", "disconnected"],
          valores: {
            active: "Ativa",
            needs_reconnect: "Precisa reconectar",
            disconnected: "Desconectada",
          },
        },
        reason: {
          rotulo: "Motivo",
          codigos: ["expired", "refused", "revoked"],
          valores: { expired: "Expirada", refused: "Recusada", revoked: "Revogada" },
        },
        permissions: { rotulo: "Permissões concedidas" },
        connected_at: { rotulo: "Conectada em", formato: "instante" },
        needs_since: { rotulo: "Precisa reconectar desde", formato: "instante" },
        updated_at: { rotulo: "Atualizada em", formato: "instante" },
        failed_at: { rotulo: "Última falha em", formato: "instante" },
        disconnected_at: { rotulo: "Desconectada em", formato: "instante" },
        content_deleted_at: { rotulo: "Conteúdo apagado em", formato: "instante" },
        changed_at: { rotulo: "Alterada em", formato: "instante" },
        changed_channel: {
          rotulo: "Canal da alteração",
          codigos: CANAIS,
          valores: {
            web: "Navegador",
            mac: "App do Mac",
            timbro: "Timbro",
            assistente: "Assistente",
            agente: "Agente",
            trabalho: "Trabalho em segundo plano",
          },
        },
      },
    },
  },
);
