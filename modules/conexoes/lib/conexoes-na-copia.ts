import { CANAIS, type ParteDosDadosDaConta, parteDaContaPorId } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { Provedor } from "./provedor.ts";

const projecao = parteDaContaPorId(
  "conexoes",
  ({ banco, titular }) =>
    banco
      .selectFrom("connections")
      .select([
        "id",
        "service",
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
        WHERE p.owner_id = connections.owner_id AND p.connection_id = connections.id AND p.granted
        ORDER BY p.permission
      )`.as("permissions"),
        sql<string[]>`ARRAY(
        SELECT p.permission FROM connection_permissions p
        WHERE p.owner_id = connections.owner_id AND p.connection_id = connections.id AND p.disabled_at IS NOT NULL
        ORDER BY p.permission
      )`.as("disabled_permissions"),
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    data: "connected_at",
    leitura: {
      titulo: "Contas e conexões",
      arquivo: "conexoes",
      omitir: ["service", "permissions", "disabled_permissions"],
      campos: {
        service_name: { rotulo: "Serviço" },
        label: { rotulo: "Conta conectada" },
        status: {
          rotulo: "Situação",
          codigos: ["active", "needs_reconnect", "disconnected"],
          valores: {
            active: "Ativa",
            needs_reconnect: "Precisa reconectar",
            disconnected: "Desconectando",
          },
        },
        reason: {
          rotulo: "Motivo",
          codigos: ["expired", "refused", "revoked"],
          valores: { expired: "Expirada", refused: "Recusada", revoked: "Revogada" },
        },
        permission_names: { rotulo: "Permissões concedidas" },
        disabled_permission_names: { rotulo: "Serviços desligados no aplicativo" },
        connected_at: { rotulo: "Conectada em", formato: "instante" },
        needs_since: { rotulo: "Precisa reconectar desde", formato: "instante" },
        updated_at: { rotulo: "Atualizada em", formato: "instante" },
        failed_at: { rotulo: "Última falha em", formato: "instante" },
        disconnected_at: { rotulo: "Desconexão pedida em", formato: "instante" },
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

export function conexoesNaCopia(provedores: ReadonlyMap<string, Provedor>): ParteDosDadosDaConta {
  return {
    ...projecao,
    async ler(contexto, depois, limite) {
      const pagina = await projecao.ler(contexto, depois, limite);
      return {
        ...pagina,
        linhas: pagina.linhas.map((linha) => {
          const provedor = provedores.get(linha.service);
          return {
            ...linha,
            service_name: provedor?.nome ?? "Serviço sem descrição",
            permission_names: linha.permissions.map(
              (id) =>
                provedor?.permissoes.find((permissao) => permissao.id === id)?.nome ??
                "Permissão sem descrição",
            ),
            disabled_permission_names: linha.disabled_permissions.map(
              (id) =>
                provedor?.permissoes.find((permissao) => permissao.id === id)?.nome ??
                "Permissão sem descrição",
            ),
          };
        }),
      };
    },
  };
}

export const calendariosNaCopia = parteDaContaPorId(
  "calendarios",
  ({ banco, titular }) =>
    banco
      .selectFrom("google_calendars")
      .select([
        "id",
        "connection_id",
        "name",
        "visible",
        "version",
        "changed_at",
        "changed_channel",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Calendários conectados",
      arquivo: "calendarios-conectados",
      campos: {
        connection_id: { rotulo: "Conexão" },
        name: { rotulo: "Nome" },
        visible: { rotulo: "Selecionado" },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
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

export const eventosGoogleNaCopia = parteDaContaPorId(
  "eventos_google",
  ({ banco, titular }) =>
    banco
      .selectFrom("google_events")
      .select([
        "id",
        "calendar_id",
        "external_id",
        "title",
        "ical_uid",
        // Como na tela: participante ainda não conferido na origem não sai.
        sql<unknown>`CASE WHEN attendees_verified THEN attendees ELSE '[]'::jsonb END`.as(
          "attendees",
        ),
        sql<boolean>`CASE WHEN attendees_verified THEN attendees_incomplete ELSE TRUE END`.as(
          "attendees_incomplete",
        ),
        "self_response",
        "location",
        "meeting_url",
        "cancelled",
        sql<string | null>`start_day::text`.as("start_day"),
        "start_at",
        "start_zone",
        sql<string | null>`end_day::text`.as("end_day"),
        "end_at",
        "end_zone",
        "series_id",
        "original_start",
        "recurrence",
        "changed_at",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Eventos dos calendários conectados",
      arquivo: "eventos-google",
      campos: {
        calendar_id: { rotulo: "Calendário" },
        external_id: { rotulo: "Identificador na origem" },
        title: { rotulo: "Título" },
        ical_uid: { rotulo: "Identificador comum do convite" },
        attendees: { rotulo: "Participantes" },
        attendees_incomplete: { rotulo: "Lista de participantes incompleta" },
        self_response: { rotulo: "Sua resposta" },
        location: { rotulo: "Local" },
        meeting_url: { rotulo: "Link da reunião" },
        cancelled: { rotulo: "Cancelado" },
        start_day: { rotulo: "Dia inicial", formato: "dia" },
        start_at: { rotulo: "Início", formato: "instante" },
        start_zone: { rotulo: "Fuso inicial" },
        end_day: { rotulo: "Dia final", formato: "dia" },
        end_at: { rotulo: "Fim", formato: "instante" },
        end_zone: { rotulo: "Fuso final" },
        series_id: { rotulo: "Série na origem" },
        original_start: { rotulo: "Início original" },
        recurrence: { rotulo: "Regras de repetição" },
        changed_at: { rotulo: "Atualizado em", formato: "instante" },
      },
    },
  },
);

/** O original externo não é copiado; a referência permite à pessoa saber o que escolheu. */
export const arquivosGoogleNaCopia = parteDaContaPorId(
  "arquivos_google",
  ({ banco, titular }) =>
    banco
      .selectFrom("google_drive_items")
      .select([
        "id",
        "connection_id",
        "external_id",
        "status",
        "created_at",
        "changed_at",
        "changed_channel",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Referências do Google Drive",
      arquivo: "arquivos-google",
      campos: {
        connection_id: { rotulo: "Conexão" },
        external_id: { rotulo: "Identificador no Google Drive" },
        status: {
          rotulo: "Situação",
          codigos: ["active", "unavailable"],
          valores: { active: "Ativo", unavailable: "Indisponível" },
        },
        created_at: { rotulo: "Escolhido em", formato: "instante" },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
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
