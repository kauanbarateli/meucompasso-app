/** Única fronteira de projeção da cópia Google para semana e Painel. */
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  instante,
  intervaloDoDia,
  paredeDe,
  somarDias,
} from "@app/base/tempo";
import {
  categoriaInicialDoConvite,
  chaveDaOcorrenciaOriginal,
  expandirSerie,
  juntarConvites,
  LIMITE_DA_SEMANA,
  type OrigemDeConvite,
  type PontoDaSerie,
} from "../dominio.ts";

interface Intervalo {
  start_day: string | null;
  start_at: string | null;
  start_zone: string | null;
  end_day: string | null;
  end_at: string | null;
  end_zone: string | null;
}

interface Participante {
  name: string | null;
  email: string | null;
  response: "accepted" | "tentative" | "declined" | "needsAction" | null;
}

/**
 * O evento de uma conta Google como a Agenda o recebe, do serviço ou da cópia do Mac. Dito aqui
 * pelo formato, para este arquivo servir aos dois sem depender do servidor de Conexões.
 */
export type LinhaDoGoogle =
  | (Intervalo & { busy: true })
  | (Intervalo & {
      busy: false;
      id: string;
      calendar_id: string;
      external_id: string;
      title: string | null;
      ical_uid: string | null;
      attendees: Participante[];
      attendees_incomplete: boolean;
      self_response: Participante["response"];
      location: string | null;
      meeting_url: string | null;
      cancelled: boolean;
      series_id: string | null;
      original_start?: unknown;
      recurrence: string[];
      event_changed_at: string;
      connection_id: string;
      connection_label: string;
      source_etag?: string | null;
      organizer_self?: boolean;
      guests_can_modify?: boolean;
      calendar_is_owner?: boolean;
      write_granted?: boolean;
    });

type Fonte = Extract<LinhaDoGoogle, { busy: false }>;
type Resposta = OrigemDeConvite["resposta"];

function resposta(valor: string | null): Resposta {
  if (valor === "accepted") return "aceito";
  if (valor === "tentative") return "talvez";
  if (valor === "declined") return "recusado";
  return "sem_resposta";
}

function pontoOriginal(fonte: Fonte): PontoDaSerie | null {
  const valor = fonte.original_start;
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const registro = valor as Record<string, unknown>;
  return {
    dia: typeof registro.date === "string" ? registro.date : null,
    instante: typeof registro.date_time === "string" ? registro.date_time : null,
    fuso: typeof registro.time_zone === "string" ? registro.time_zone : null,
  };
}

function limites(linha: LinhaDoGoogle, fuso: Fuso) {
  try {
    const inicio = linha.start_day
      ? intervaloDoDia(diaCivil(linha.start_day), fuso).inicio
      : linha.start_at
        ? instante(linha.start_at)
        : null;
    const fim = linha.end_day
      ? intervaloDoDia(diaCivil(linha.end_day), fuso).inicio
      : linha.end_at
        ? instante(linha.end_at)
        : null;
    return inicio && fim && inicio < fim ? { inicio, fim } : null;
  } catch {
    return null;
  }
}

/** Séries entram aqui e suas instâncias substituem os originais na mesma conta e calendário. */
export function expandirEventosGoogle(
  linhas: readonly LinhaDoGoogle[],
  startsOn: DiaCivil,
  fuso: Fuso,
  categorias: Readonly<Record<string, "meetings" | "work" | "study" | "personal">> = {},
  dias = 7,
) {
  const inicioSemana = intervaloDoDia(startsOn, fuso).inicio;
  const fimSemana = intervaloDoDia(somarDias(startsOn, dias), fuso).inicio;
  const ocupados: { busy: true; starts_at: string; ends_at: string }[] = [];
  const fontes: (OrigemDeConvite & {
    dado: Fonte;
    inicio: string;
    fim: string;
    diaInteiro: boolean;
  })[] = [];
  const completas = linhas.filter((linha): linha is Fonte => !linha.busy);
  const chave = (linha: Fonte, serie: string) =>
    JSON.stringify([linha.connection_id, linha.calendar_id, serie]);
  const mestres = new Map<string, Fonte>();
  const excecoesPorSerie = new Map<string, PontoDaSerie[]>();
  for (const linha of completas) {
    if (linha.recurrence.length) mestres.set(chave(linha, linha.external_id), linha);
    if (linha.series_id) {
      const ponto = pontoOriginal(linha);
      if (!ponto) continue;
      const id = chave(linha, linha.series_id);
      const lista = excecoesPorSerie.get(id) ?? [];
      lista.push(ponto);
      excecoesPorSerie.set(id, lista);
    }
  }
  let pendente = false;
  let limitada = false;
  const adicionar = (
    linha: Fonte,
    inicio: string,
    fim: string,
    original: string | null,
    diaInteiro: boolean,
    icalUid = linha.ical_uid,
  ) => {
    if (linha.cancelled || inicio >= fimSemana || fim <= inicioSemana) return;
    fontes.push({
      conexao: linha.connection_id,
      evento: linha.id,
      identificadorDaReuniao: icalUid,
      ocorrenciaOriginal: original,
      cancelado: false,
      resposta: resposta(linha.self_response),
      dado: linha,
      inicio,
      fim,
      diaInteiro,
    });
  };
  for (const linha of linhas) {
    if (linha.busy) {
      const intervalo = limites(linha, fuso);
      if (intervalo && intervalo.inicio < fimSemana && intervalo.fim > inicioSemana)
        ocupados.push({ busy: true, starts_at: intervalo.inicio, ends_at: intervalo.fim });
      continue;
    }
    if (linha.cancelled) continue;
    if (linha.recurrence.length) {
      const excecoes = excecoesPorSerie.get(chave(linha, linha.external_id)) ?? [];
      const serie = expandirSerie(
        {
          inicio: { dia: linha.start_day, instante: linha.start_at, fuso: linha.start_zone },
          fim: { dia: linha.end_day, instante: linha.end_at, fuso: linha.end_zone },
          regras: linha.recurrence,
        },
        { desde: inicioSemana, ate: fimSemana, fusoDaConta: fuso },
        { excecoes, limite: LIMITE_DA_SEMANA + 1 },
      );
      pendente ||= serie.regraDesconhecida;
      limitada ||= serie.limitada;
      for (const ocorrencia of serie.ocorrencias)
        adicionar(
          linha,
          ocorrencia.inicio,
          ocorrencia.fim,
          ocorrencia.original,
          ocorrencia.diaInteiro,
        );
      continue;
    }
    const intervalo = limites(linha, fuso);
    if (!intervalo) continue;
    const original = pontoOriginal(linha);
    const inicioOriginal = original
      ? chaveDaOcorrenciaOriginal(original, fuso)
      : linha.series_id
        ? null
        : chaveDaOcorrenciaOriginal(
            { dia: linha.start_day, instante: linha.start_at, fuso: linha.start_zone },
            fuso,
          );
    const mestre = linha.series_id ? mestres.get(chave(linha, linha.series_id)) : undefined;
    adicionar(
      linha,
      intervalo.inicio,
      intervalo.fim,
      inicioOriginal,
      Boolean(linha.start_day),
      linha.ical_uid ?? mestre?.ical_uid ?? null,
    );
  }
  const externos = juntarConvites(fontes).flatMap((grupo) => {
    const fonte = [...grupo.origens].sort((a, b) =>
      b.dado.event_changed_at.localeCompare(a.dado.event_changed_at),
    )[0];
    if (!fonte) return [];
    const linha = fonte.dado;
    const chaveDaCategoria =
      fonte.identificadorDaReuniao && fonte.ocorrenciaOriginal
        ? JSON.stringify(["uid", fonte.identificadorDaReuniao, fonte.ocorrenciaOriginal])
        : JSON.stringify([
            "origem",
            linha.connection_id,
            linha.calendar_id,
            linha.external_id,
            fonte.ocorrenciaOriginal,
          ]);
    const parede = paredeDe(instante(fonte.inicio), fuso);
    const date = fonte.diaInteiro
      ? diaCivil(parede.slice(0, 10))
      : diaCivilDe(instante(fonte.inicio), fuso);
    return [
      {
        event_id: linha.id,
        original_date: date,
        title: linha.title ?? "Sem título",
        category:
          categorias[chaveDaCategoria] ?? categoriaInicialDoConvite(linha.attendees.length > 0),
        has_description: false,
        starts_at: instante(fonte.inicio),
        ends_at: instante(fonte.fim),
        schedule: fonte.diaInteiro
          ? { date, time_zone: fuso, time: null, duration_minutes: null }
          : {
              date,
              time_zone: fuso,
              time: parede.slice(11, 16),
              duration_minutes: (Date.parse(fonte.fim) - Date.parse(fonte.inicio)) / 60_000,
            },
        external: {
          original: fonte.ocorrenciaOriginal,
          category_key: chaveDaCategoria,
          category_override: categorias[chaveDaCategoria] ?? null,
          response: grupo.resposta,
          sources: grupo.origens.map((origem) => {
            const { dado } = origem;
            return {
              connection_id: dado.connection_id,
              connection_label: dado.connection_label,
              event_id: dado.id,
              calendar_id: dado.calendar_id,
              occurrence_key:
                dado.series_id || dado.recurrence.length
                  ? origem.ocorrenciaOriginal
                    ? JSON.stringify([
                        dado.series_id ?? dado.external_id,
                        origem.ocorrenciaOriginal,
                      ])
                    : null
                  : JSON.stringify([dado.external_id, "unico"]),
              source_etag: dado.source_etag ?? null,
              organizer_self: dado.organizer_self === true,
              guests_can_modify: dado.guests_can_modify === true,
              calendar_is_owner: dado.calendar_is_owner === true,
              write_granted: dado.write_granted === true,
              recurring: Boolean(dado.series_id || dado.recurrence.length),
              title: dado.title,
              location: dado.location,
              meeting_url: dado.meeting_url,
              self_response: dado.self_response,
              attendees_incomplete: dado.attendees_incomplete,
              attendees: dado.attendees,
            };
          }),
        },
      },
    ];
  });
  return { externos, ocupados, pendente, limitada };
}
