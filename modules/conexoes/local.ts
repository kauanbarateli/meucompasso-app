/**
 * O que o app local usa de Conexões: as contas por chave e os eventos das contas Google na cópia do
 * Mac, estes só para leitura, com as regras do serviço.
 */
import type { Visao } from "@app/sync/motor";
import { linkSeguroDoGoogle } from "./lib/link-google.ts";

export {
  APRESENTACAO_DO_CLICKUP,
  FORMATO_DA_CHAVE_DO_CLICKUP,
  PERMISSOES_DO_CLICKUP,
} from "./lib/clickup-dados.ts";
export {
  type ChaveNoAparelho,
  type ContaDoServico,
  type ContasNoMac,
  montarContasNoMac,
  type PedidoDeConexao,
  type PortaDasContas,
  type ProvedorNoMac,
  type RecusaNoAparelho,
} from "./lib/contas-no-mac.ts";
export { inicioDaJanela as inicioDaJanelaDeEventosGoogle } from "./lib/janela-google.ts";

type Resposta = "accepted" | "tentative" | "declined" | "needsAction" | null;

const texto = (valor: unknown) => (typeof valor === "string" ? valor : null);

const resposta = (valor: unknown): Resposta =>
  valor === "accepted" || valor === "tentative" || valor === "declined" || valor === "needsAction"
    ? valor
    : null;

/** O que a cópia guarda como texto em JSON. O que não se lê vira o vazio do campo. */
function lido(valor: unknown): unknown {
  if (typeof valor !== "string") return null;
  try {
    return JSON.parse(valor);
  } catch {
    return null;
  }
}

function lista(valor: unknown): unknown[] {
  const itens = lido(valor);
  return Array.isArray(itens) ? itens : [];
}

const participantes = (valor: unknown) =>
  lista(valor).map((item) => {
    const { name, email, response } = (item ?? {}) as Record<string, unknown>;
    return { name: texto(name), email: texto(email), response: resposta(response) };
  });

export function eventosGoogleDaCopia(visao: Visao) {
  return visao.registros.flatMap(({ type, entity_id, fields }) => {
    const conexao = texto(fields.connection_id);
    if (type !== "evento_google" || !conexao) return [];
    return [
      {
        busy: false as const,
        id: entity_id,
        connection_id: conexao,
        connection_label: texto(fields.connection_label) ?? "",
        calendar_id: texto(fields.calendar_id) ?? "",
        external_id: texto(fields.external_id) ?? "",
        title: texto(fields.title),
        cancelled: fields.cancelled === true,
        ical_uid: texto(fields.ical_uid),
        attendees: participantes(fields.attendees),
        attendees_incomplete: fields.attendees_incomplete === true,
        self_response: resposta(fields.self_response),
        location: texto(fields.location),
        meeting_url: linkSeguroDoGoogle(texto(fields.meeting_url)),
        start_day: texto(fields.start_day),
        start_at: texto(fields.start_at),
        start_zone: texto(fields.start_zone),
        end_day: texto(fields.end_day),
        end_at: texto(fields.end_at),
        end_zone: texto(fields.end_zone),
        series_id: texto(fields.series_id),
        original_start: lido(fields.original_start),
        recurrence: lista(fields.recurrence).filter(
          (regra): regra is string => typeof regra === "string",
        ),
        event_changed_at: texto(fields.event_changed_at) ?? "",
      },
    ];
  });
}
