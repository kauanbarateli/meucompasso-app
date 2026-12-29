import type { Id } from "@app/base/identificadores";
import type { Canal, Comando, Contexto, DadosDaConta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { desconexao } from "../contrato.ts";
import { passar } from "../dominio.ts";
import { apagarPedido, bloquearIdentidadeDosPedidos } from "./autorizacao.ts";
import { apagarCalendariosDoGoogle } from "./calendarios-google.ts";
import { acabouPrazoDaExclusao, encerrarRevogacao, garantirRevogacao, RENOVAR } from "./ciclo.ts";
import {
  arquivosGoogleNaCopia,
  calendariosNaCopia,
  conexoesNaCopia,
  eventosGoogleNaCopia,
} from "./conexoes-na-copia.ts";
import { carregarContas } from "./consulta.ts";
import { travarDiario } from "./diario-google.ts";
import { em, travarTrabalhos } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { GOOGLE, SELETOR_DRIVE } from "./google-constantes.ts";
import { gravarConexao, lerConexao, listarConexoes, travarContas } from "./linhas.ts";
import { despertarRevogacoes, marcarExclusao, prepararRevogacoesDaExclusao } from "./revogacoes.ts";

/** O provedor que só aceita chave, ou a conta que foi conectada com uma. */
async function conectadaPorChave(
  fontes: FontesDoModulo,
  { banco, titular }: Contexto,
  { id, servico }: { id: Id; servico: string },
) {
  const provedor = fontes.provedores.get(servico);
  if (!provedor?.porChave) return false;
  if (provedor.semAutorizacao) return true;
  // Ilegível, segue o caminho comum, que já sabe lidar com isso.
  const segredo = await fontes.segredos.ler(banco, titular, id).catch(() => null);
  return Boolean(segredo && typeof segredo === "object" && "daPessoa" in segredo);
}

async function desligar(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  canal: Canal,
  { comando = false, excluir = false } = {},
): Promise<boolean> {
  const { banco, titular, agora } = contexto;
  const conexao = await lerConexao(contexto, id, "escrita");
  if (!conexao) return true;
  if (excluir && acabouPrazoDaExclusao(conexao, agora)) {
    await encerrarRevogacao(fontes, contexto, conexao, false);
    return true;
  }
  const inicioDaExclusao = excluir && !conexao.exclusaoDesde ? { deletion_started_at: agora } : {};
  const desligada = passar(conexao, { tipo: "desconectada" }, agora);
  if (!desligada) {
    if (comando || (excluir && !conexao.exclusaoDesde)) {
      await gravarConexao(contexto, id, conexao, canal, inicioDaExclusao);
    }
    await garantirRevogacao(fontes, contexto, id);
    return false;
  }
  await banco
    .updateTable("jobs")
    .set((e) => ({
      status: "canceled",
      finished_at: agora,
      lease_until: null,
      version: e("version", "+", 1),
    }))
    .where("owner_id", "=", titular)
    .where("connection_id", "=", id)
    // A renovação que já chamou a origem mantém a vez até voltar. Sua geração perdeu a
    // validade e a revogação espera o provedor devolver o controle dessa chamada.
    .where((e) =>
      e.or([
        e("status", "=", "pending"),
        e.and([e("status", "=", "running"), e("entity_type", "!=", RENOVAR)]),
      ]),
    )
    .execute();
  await gravarConexao(contexto, id, desligada, canal, {
    disconnected_at: agora,
    content_deleted_at: agora,
    retry_count: 0,
    ...inicioDaExclusao,
  });
  if (conexao.servico === GOOGLE) await apagarCalendariosDoGoogle(contexto, id);
  await fontes.provedores
    .get(conexao.servico)
    ?.apagarConteudo?.(contexto, { conexao: id, permissoes: null });

  const pedidos = await banco
    .selectFrom("connection_requests")
    .select("id")
    .where("owner_id", "=", titular)
    .where(
      "service",
      "in",
      conexao.servico === GOOGLE ? [GOOGLE, SELETOR_DRIVE] : [conexao.servico],
    )
    .where("connection_id", "=", id)
    .where("consumed_at", "is", null)
    .execute();
  for (const pedido of pedidos) await apagarPedido(fontes.segredos, contexto, pedido.id as Id);
  await bloquearIdentidadeDosPedidos(contexto, conexao.servico, conexao.identidade);
  // A chave não se revoga do lado de lá: sai daqui na mesma transação, sem ficar "Desconectando".
  if (await conectadaPorChave(fontes, contexto, conexao)) {
    await encerrarRevogacao(fontes, contexto, { ...conexao, ...desligada }, true);
    return true;
  }
  await despertarRevogacoes(contexto, conexao);
  await garantirRevogacao(fontes, contexto, id);
  return false;
}

export function comandoDeDesconexao(fontes: FontesDoModulo): Comando {
  return {
    operacao: "editar",
    // Revogar um serviço nunca sai para cliente de fora.
    soNoAplicativo: true,
    campos: desconexao,
    entidade: {
      tipo: "conexao",
      async ler(contexto, id) {
        await travarContas(contexto);
        await travarTrabalhos(contexto, id);
        const linha = await lerConexao(contexto, id, "escrita");
        return (
          linha && {
            versao: linha.versao,
            campos: { connected: linha.situacao !== "desconectada" },
            alteradoEm: linha.alteradaEm,
            canal: linha.canal,
          }
        );
      },
      async atualizar(contexto, id, { canal }) {
        await desligar(fontes, contexto, id, canal, { comando: true });
      },
      async inserir() {
        throw new Error("Use a autorização do serviço.");
      },
      async remover() {
        throw new Error("Use a desconexão do serviço.");
      },
    },
  };
}

/** A exclusão da conta começa pela revogação, com a fila ainda disponível para novas tentativas. */
export async function prepararExclusao(fontes: FontesDoModulo, contexto: Contexto) {
  await travarDiario(contexto);
  await travarContas(contexto);
  await marcarExclusao(contexto);
  const conexoes = await listarConexoes(contexto);
  for (const conexao of conexoes) await travarTrabalhos(contexto, conexao.id);
  let concluiu = true;
  for (const conexao of conexoes) {
    if (!(await desligar(fontes, contexto, conexao.id, "trabalho", { excluir: true }))) {
      concluiu = false;
    }
  }
  const pedidos = await contexto.banco
    .selectFrom("connection_requests")
    .select(["id", "consumed_at"])
    .where("owner_id", "=", contexto.titular)
    .execute();
  const corte = Date.parse(em(contexto.agora, -2 * fontes.prazoMs));
  for (const pedido of pedidos) {
    if (pedido.consumed_at instanceof Date && pedido.consumed_at.getTime() > corte) {
      // O retorno ainda pode receber uma credencial. Mantenha a conta até ele decidir.
      concluiu = false;
    } else {
      await apagarPedido(fontes.segredos, contexto, pedido.id as Id);
    }
  }
  return (await prepararRevogacoesDaExclusao(fontes, contexto)) && concluiu;
}

/**
 * Depois das revogações, ou do prazo delas, sai tudo o que é da conta, com as credenciais que
 * restarem. Os filhos antes dos pais.
 */
export async function excluirDoTitular({ banco, titular }: Contexto) {
  for (const tabela of [
    "connection_private.connection_secrets",
    "connection_requests",
    "connection_request_starts",
    "connection_revocations",
    "connection_permissions",
    "google_event_loads",
    "google_events",
    "google_calendars",
    "google_drive_items",
    "connections",
    "connection_account_deletions",
  ]) {
    await sql`DELETE FROM ${sql.table(tabela)} WHERE owner_id = ${titular}`.execute(banco);
  }
}

export function dadosDasConexoes(
  fontes: FontesDoModulo,
): Extract<DadosDaConta, { soNoAplicativo?: never }> {
  return {
    partes: [
      conexoesNaCopia(fontes.provedores),
      calendariosNaCopia,
      eventosGoogleNaCopia,
      arquivosGoogleNaCopia,
    ],
    async exportar(contexto) {
      const { conexoes, permissoes } = await carregarContas(contexto);
      const calendarios = await contexto.banco
        .selectFrom("google_calendars")
        .select(["id", "connection_id", "name", "visible"])
        .where("owner_id", "=", contexto.titular)
        .orderBy("id")
        .execute();
      const eventosGoogle = await contexto.banco
        .selectFrom("google_events")
        .select([
          "id",
          "calendar_id",
          "title",
          "ical_uid",
          "attendees",
          "attendees_incomplete",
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
        ])
        .where("owner_id", "=", contexto.titular)
        .orderBy("id")
        .execute();
      const arquivosGoogle = await contexto.banco
        .selectFrom("google_drive_items")
        .select(["id", "connection_id", "external_id", "status", "created_at"])
        .where("owner_id", "=", contexto.titular)
        .orderBy("id")
        .execute();
      return {
        ...(arquivosGoogle.length > 0 && { arquivos_google: arquivosGoogle }),
        ...(calendarios.length > 0 && { calendarios }),
        ...(eventosGoogle.length > 0 && { eventos_google: eventosGoogle }),
        conexoes: conexoes.map(
          ({ id, servico, rotulo, situacao, motivo, conectadaEm, atualizadaEm }) => ({
            id,
            servico,
            rotulo,
            situacao,
            motivo,
            conectadaEm,
            atualizadaEm,
            permissoes: permissoes
              .filter((linha) => linha.connection_id === id && linha.granted)
              .map((linha) => linha.permission)
              .sort(),
            servicos_desligados: permissoes
              .filter((linha) => linha.connection_id === id && linha.disabled_at !== null)
              .map((linha) => linha.permission)
              .sort(),
          }),
        ),
      };
    },
    excluirDoTitular,
  };
}
