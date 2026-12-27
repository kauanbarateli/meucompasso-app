/** Regras de eventos próprios e da semana. Relógio e fuso da conta entram por parâmetro. */
import type { Id } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
  instanteDaParede,
  intervaloDoDia,
  paredeDe,
  somarDias,
} from "@app/base/tempo";
import { selecionarPrioridadesDoDia } from "@app/painel/dominio";

export const categorias = ["meetings", "work", "study", "personal"] as const;
export type Categoria = (typeof categorias)[number];

export type Horario = { date: DiaCivil; time_zone: Fuso } & (
  | { time: null; duration_minutes: null }
  | { time: string; duration_minutes: number }
);

export type HorarioComHora = Extract<Horario, { time: string }>;

export function mesmoHorario(a: Horario, b: Horario) {
  return (
    a.date === b.date &&
    a.time === b.time &&
    a.time_zone === b.time_zone &&
    a.duration_minutes === b.duration_minutes
  );
}

export interface ReservaDeTempo {
  task_id: Id;
  schedule: HorarioComHora;
}

export interface Compromisso {
  title: string;
  location?: string;
  description?: string;
  category: Categoria;
  schedule: Horario;
}

export type Repeticao =
  | { frequency: "daily" | "monthly"; until: DiaCivil | null }
  | { frequency: "weekly"; weekdays: readonly number[]; until: DiaCivil | null };

export interface Excecao {
  original_date: DiaCivil;
  replacement: Compromisso | null;
}

export interface DefinicaoDeEvento extends Compromisso {
  recurrence: Repeticao | null;
  exceptions: readonly Excecao[];
}

export type Quando = Pick<DefinicaoDeEvento, "schedule" | "recurrence">;

export function ordenarDiasDaSemana(dias: readonly number[]) {
  return [...dias].sort((a, b) => a - b);
}

/** Forma canônica que o cliente usa tanto no valor visto quanto no próximo. */
export function quandoDoEvento({ schedule, recurrence }: Quando): Quando {
  if (recurrence?.frequency !== "weekly") return { schedule, recurrence };
  return {
    schedule,
    recurrence: { ...recurrence, weekdays: ordenarDiasDaSemana(recurrence.weekdays) },
  };
}

export interface Evento extends DefinicaoDeEvento {
  id: string;
  task_id?: Id;
}

export interface Ocorrencia extends Compromisso {
  event_id: string;
  task_id?: Id;
  original_date: DiaCivil;
  starts_at: Instante;
  ends_at: Instante;
}

const MILISSEGUNDOS_POR_DIA = 86_400_000;

export const LIMITE_DA_SEMANA = 500;
export const LIMITE_DE_EXCECOES = 100;
export const DURACAO_MAXIMA_MINUTOS = 24 * 60;

function diaDaSemana(dia: DiaCivil): number {
  return new Date(`${dia}T00:00:00Z`).getUTCDay();
}

export function inicioDaSemana(dia: DiaCivil): DiaCivil {
  return somarDias(dia, -((diaDaSemana(dia) + 6) % 7));
}

export function ocorreEm(evento: Quando, dia: DiaCivil) {
  const inicio = evento.schedule.date;
  const regra = evento.recurrence;
  if (!regra) return dia === inicio;
  if (dia < inicio || (regra.until && dia > regra.until)) return false;
  switch (regra.frequency) {
    case "daily":
      return true;
    case "weekly":
      return regra.weekdays.includes(diaDaSemana(dia));
    case "monthly":
      return dia.slice(8) === inicio.slice(8);
  }
}

/** Uma semana completa basta para conferir se há um primeiro dia escolhido. */
export function temOcorrencia(evento: Quando): boolean {
  const termino = evento.recurrence?.until;
  if (!termino) return true;
  const inicio = evento.schedule.date;
  if (inicio > termino) return false;
  if (evento.recurrence?.frequency !== "weekly") return true;
  for (let dias = 0; dias < 7; dias++) {
    const data = somarDias(inicio, dias);
    if (ocorreEm(evento, data)) return true;
    if (data >= termino) break;
  }
  return false;
}

export function horarioDaOcorrencia(evento: DefinicaoDeEvento, dia: DiaCivil): Horario | null {
  if (!ocorreEm(evento, dia)) return null;
  const excecao = evento.exceptions.find(({ original_date }) => original_date === dia);
  if (excecao) return excecao.replacement?.schedule ?? null;
  return { ...evento.schedule, date: dia };
}

export type MudancaEmEvento =
  | { scope: "one"; exception: Excecao }
  | { scope: "all"; action: "edit"; replacement: Omit<DefinicaoDeEvento, "exceptions"> }
  | { scope: "all"; action: "move"; schedule: Horario }
  | { scope: "all"; action: "delete" };

export function deslocarRepeticao(
  evento: { schedule: Pick<Horario, "date">; recurrence: Repeticao | null },
  data: DiaCivil,
): Repeticao | null {
  const regra = evento.recurrence;
  if (!regra) return null;
  const dias = (Date.parse(data) - Date.parse(evento.schedule.date)) / MILISSEGUNDOS_POR_DIA;
  const until = regra.until ? somarDias(regra.until, dias) : null;
  if (regra.frequency !== "weekly") return { ...regra, until };
  const deslocamento = ((dias % 7) + 7) % 7;
  const weekdays = ordenarDiasDaSemana(regra.weekdays.map((dia) => (dia + deslocamento) % 7));
  return { ...regra, until, weekdays };
}

/** A confirmação de Todos vale para cada exceção, inclusive as que ficam fora da semana. */
export function aplicarMudanca(evento: DefinicaoDeEvento, mudanca: MudancaEmEvento) {
  if (mudanca.scope === "one") {
    if (!evento.recurrence || !ocorreEm(evento, mudanca.exception.original_date)) {
      throw new RangeError("O dia original não faz parte da série.");
    }
    const exceptions = [
      ...evento.exceptions.filter((e) => e.original_date !== mudanca.exception.original_date),
      mudanca.exception,
    ].sort((a, b) => a.original_date.localeCompare(b.original_date));
    return { event: { ...evento, exceptions }, exceptions_removed: 0 };
  }
  const exceptions_removed = evento.exceptions.length;
  const event = (() => {
    switch (mudanca.action) {
      case "edit":
        return { ...mudanca.replacement, exceptions: [] };
      case "move":
        return {
          ...evento,
          schedule: mudanca.schedule,
          recurrence: deslocarRepeticao(evento, mudanca.schedule.date),
          exceptions: [],
        };
      case "delete":
        return null;
    }
  })();
  return { event, exceptions_removed };
}

export function intervaloDoHorario(
  { date, time, time_zone, duration_minutes }: Horario,
  fusoDaConta: Fuso,
) {
  // Dia inteiro ocupa o dia civil da grade, inclusive quando a conta muda de fuso.
  if (time === null) {
    const { inicio, fim } = intervaloDoDia(date, fusoDaConta);
    return { starts_at: inicio, ends_at: fim };
  }
  const starts_at = instanteDaParede(`${date}T${time}`, time_zone);
  if (!starts_at) throw new RangeError("Horário inválido.");
  const ends_at = instante(
    new Date(Date.parse(starts_at) + duration_minutes * 60_000).toISOString(),
  );
  return { starts_at, ends_at };
}

function ocorrencia(
  event_id: string,
  original_date: DiaCivil,
  dados: Compromisso & { task_id?: Id },
  fusoDaConta: Fuso,
): Ocorrencia {
  return { ...dados, event_id, original_date, ...intervaloDoHorario(dados.schedule, fusoDaConta) };
}

function* diasCandidatos(
  evento: Evento,
  inicio: Instante,
  fim: Instante,
  inicioCivil: DiaCivil,
  fimCivil: DiaCivil,
) {
  if (!evento.recurrence) {
    yield evento.schedule.date;
    return;
  }
  const { date, time, time_zone } = evento.schedule;
  const doEvento = diaCivilDe(inicio, time_zone);
  // Uma duração de 24h pode cobrir três dias civis quando há um salto no relógio.
  const desdeDoEvento = doEvento < "0001-01-03" ? diaCivil("0001-01-01") : somarDias(doEvento, -2);
  const desde = time === null ? inicioCivil : desdeDoEvento;
  const ate = time === null ? fimCivil : diaCivilDe(fim, time_zone);
  const comecaNaJanela = date > desde;
  for (let dia = comecaNaJanela ? date : desde; dia <= ate; dia = somarDias(dia, 1)) {
    if (ocorreEm(evento, dia)) yield dia;
    if (dia === ate) break;
  }
}

function limiteDoDia(dia: DiaCivil, zona: Fuso): Instante {
  const limite = instanteDaParede(dia, zona);
  if (!limite) throw new RangeError("Dia inválido.");
  return limite;
}

export function projetarSemana(
  eventos: Iterable<Evento>,
  dia: DiaCivil,
  fusoDaConta: Fuso,
  aPartirDe?: Instante,
) {
  return projetarIntervalo(eventos, inicioDaSemana(dia), fusoDaConta, aPartirDe);
}

/** Sete dias civis a partir do início pedido, também quando começa no meio da semana. */
export function projetarIntervalo(
  eventos: Iterable<Evento>,
  starts_on: DiaCivil,
  fusoDaConta: Fuso,
  aPartirDe?: Instante,
  limite = LIMITE_DA_SEMANA,
) {
  const ends_before = somarDias(starts_on, 7);
  const inicio = limiteDoDia(starts_on, fusoDaConta);
  const fim = limiteDoDia(ends_before, fusoDaConta);
  const occurrences: Ocorrencia[] = [];
  const guardar = (oc: Ocorrencia) => {
    if (oc.starts_at < fim && oc.ends_at > inicio && (!aPartirDe || oc.ends_at > aPartirDe)) {
      occurrences.push(oc);
    }
  };
  for (const evento of eventos) {
    const excecoes = new Set(evento.exceptions.map((e) => e.original_date));
    for (const data of diasCandidatos(evento, inicio, fim, starts_on, ends_before)) {
      if (excecoes.has(data)) continue;
      const dados = {
        ...(evento.task_id && { task_id: evento.task_id }),
        title: evento.title,
        location: evento.location ?? "",
        description: evento.description ?? "",
        category: evento.category,
        schedule: { ...evento.schedule, date: data },
      };
      guardar(ocorrencia(evento.id, data, dados, fusoDaConta));
    }
    for (const excecao of evento.exceptions) {
      if (!excecao.replacement) continue;
      const { replacement } = excecao;
      guardar(
        ocorrencia(
          evento.id,
          excecao.original_date,
          {
            ...replacement,
            location: replacement.location ?? evento.location ?? "",
            description: replacement.description ?? evento.description ?? "",
          },
          fusoDaConta,
        ),
      );
    }
  }
  const limited = occurrences.length > LIMITE_DA_SEMANA;
  occurrences.sort(
    (a, b) =>
      a.starts_at.localeCompare(b.starts_at) ||
      b.ends_at.localeCompare(a.ends_at) ||
      a.event_id.localeCompare(b.event_id) ||
      a.original_date.localeCompare(b.original_date),
  );
  return { starts_on, ends_before, limited, occurrences: occurrences.slice(0, limite) };
}

interface TrechoNoDia<T extends Ocorrencia> {
  ocorrencia: T;
  inicio: Instante;
  fim: Instante;
}

export function ocorrenciasNoDia<T extends Ocorrencia>(
  ocorrencias: readonly T[],
  dia: DiaCivil,
  zona: Fuso,
) {
  const { inicio, fim } = intervaloDoDia(dia, zona);
  return ocorrencias.flatMap((ocorrencia): TrechoNoDia<T>[] => {
    if (ocorrencia.starts_at >= fim || ocorrencia.ends_at <= inicio) return [];
    const vemDoDiaAnterior = ocorrencia.starts_at < inicio;
    const segueNoDiaSeguinte = ocorrencia.ends_at > fim;
    return [
      {
        ocorrencia,
        inicio: vemDoDiaAnterior ? inicio : ocorrencia.starts_at,
        fim: segueNoDiaSeguinte ? fim : ocorrencia.ends_at,
      },
    ];
  });
}

interface Faixa<T extends Ocorrencia> extends TrechoNoDia<T> {
  /** Nulo indica que a ocorrência deve entrar em “mais N”. */
  coluna: number | null;
  colunas: number;
}

export function distribuirHorarios<T extends Ocorrencia>(
  trechos: readonly TrechoNoDia<T>[],
): Faixa<T>[] {
  const horarios = trechos
    .filter(({ ocorrencia }) => ocorrencia.schedule.time !== null)
    .sort((a, b) => a.inicio.localeCompare(b.inicio) || b.fim.localeCompare(a.fim));
  const faixas: Faixa<T>[] = [];
  let grupo: Faixa<T>[] = [];
  let fimDoGrupo: Instante | undefined;
  let ocupadas: Instante[] = [];

  const fecharGrupo = () => {
    for (const faixa of grupo) faixas.push({ ...faixa, colunas: ocupadas.length });
    grupo = [];
    ocupadas = [];
  };
  for (const trecho of horarios) {
    if (fimDoGrupo === undefined || fimDoGrupo <= trecho.inicio) {
      fecharGrupo();
      fimDoGrupo = trecho.fim;
    } else if (fimDoGrupo < trecho.fim) {
      fimDoGrupo = trecho.fim;
    }

    const vaga = ocupadas.findIndex((fim) => fim <= trecho.inicio);
    const indice = vaga >= 0 ? vaga : ocupadas.length;
    const coluna = indice < 3 ? indice : null;
    if (coluna !== null) ocupadas[coluna] = trecho.fim;
    grupo.push({ ...trecho, coluna, colunas: 0 });
  }
  fecharGrupo();
  return faixas;
}

/** Seleciona compromissos distintos usando a mesma ordem do Painel. */
export function selecionarAgendaDoSeuDia(
  ocorrencias: readonly Ocorrencia[],
  agora: Instante,
  fuso: Fuso,
) {
  const itens = ocorrencias
    .filter((oc) => oc.ends_at > agora)
    .map((oc) => {
      const parede = paredeDe(oc.starts_at, fuso);
      return {
        id: `${oc.event_id}:${oc.original_date}`,
        registro: oc.task_id ? `tarefa:${oc.task_id}` : `agenda:${oc.event_id}:${oc.original_date}`,
        titulo: oc.title,
        dia:
          diaCivilDe(oc.starts_at, fuso) < diaCivilDe(agora, fuso)
            ? diaCivilDe(agora, fuso)
            : diaCivil(parede.slice(0, 10)),
        hora: oc.schedule.time === null ? null : parede.slice(11, 16),
        ocorrencia: oc,
      };
    });
  return selecionarPrioridadesDoDia(itens, agora, fuso, 6).map(({ ocorrencia }) => ocorrencia);
}

/** Uma origem já autorizada e visível para a pessoa na leitura atual. */
export interface OrigemDeConvite {
  conexao: string;
  evento: string;
  identificadorDaReuniao: string | null;
  ocorrenciaOriginal: string | null;
  cancelado: boolean;
  resposta: "aceito" | "talvez" | "sem_resposta" | "recusado";
}

/**
 * Junta só origens previamente autorizadas. Os demais dados continuam em cada origem, para
 * que ocultar uma conta não deixe na tela campos que só vieram dela.
 */
export function juntarConvites<T extends OrigemDeConvite>(origens: readonly T[]) {
  const grupos: { origens: T[]; resposta: OrigemDeConvite["resposta"] }[] = [];
  const indices = new Map<string, number>();
  const prioridade: Record<OrigemDeConvite["resposta"], number> = {
    aceito: 0,
    talvez: 1,
    sem_resposta: 2,
    recusado: 3,
  };
  for (const origem of origens) {
    if (origem.cancelado) continue;
    const reuniao = origem.identificadorDaReuniao;
    const ocorrencia = origem.ocorrenciaOriginal;
    const chave =
      reuniao?.trim() && ocorrencia?.trim() ? JSON.stringify([reuniao, ocorrencia]) : null;
    const indice = chave === null ? undefined : indices.get(chave);
    if (indice === undefined) {
      if (chave !== null) indices.set(chave, grupos.length);
      grupos.push({ origens: [origem], resposta: origem.resposta });
    } else {
      const grupo = grupos[indice];
      if (!grupo) throw new Error("Grupo de convite ausente.");
      grupo.origens.push(origem);
      if (prioridade[origem.resposta] < prioridade[grupo.resposta])
        grupo.resposta = origem.resposta;
    }
  }
  return grupos;
}

/** A categoria inicial nunca supõe trabalho ou estudo a partir dos dados da origem. */
export function categoriaInicialDoConvite(outrosParticipantes: boolean): Categoria {
  return outrosParticipantes ? "meetings" : "personal";
}

/** O endereço só é apresentado quando pode ser aberto em HTTPS sem credenciais embutidas. */
export function linkSeguroDaReuniao(endereco: string | null) {
  if (!endereco) return null;
  try {
    const url = new URL(endereco);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return { endereco: url.href, dominio: url.hostname };
  } catch {
    return null;
  }
}
