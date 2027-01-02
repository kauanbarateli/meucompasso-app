/** Regras de eventos próprios e da semana. Relógio e fuso da conta entram por parâmetro. */
import type { Id } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  fuso as fusoConhecido,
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

export function recusaDaSerie(quando: Quando | undefined) {
  return quando && !temOcorrencia(quando)
    ? "A repetição precisa ter uma ocorrência até a data de término."
    : null;
}

/** As recusas que o serviço e o aparelho dizem do mesmo jeito. */
export const IDENTIFICADOR_OCUPADO = {
  code: "invalido",
  message: "Já existe um compromisso com esse identificador.",
} as const;
export const TAREFA_AUSENTE = {
  code: "nao_encontrado",
  message: "Tarefa não encontrada.",
} as const;
export const OCORRENCIA_INVALIDA = {
  code: "invalido",
  message: "Confira a ocorrência e tente de novo.",
} as const;

/** O horário que a pessoa via ainda é o gravado; se não é, o conflito é de `quando`. */
export function conflitoDoHorario(atual: Horario | null | undefined, visto: Horario) {
  return atual && mesmoHorario(atual, visto) ? null : ({ conflito: "quando" } as const);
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

/** Sete dias civis, ou os que forem pedidos, a partir do início, mesmo no meio da semana. */
export function projetarIntervalo(
  eventos: Iterable<Evento>,
  starts_on: DiaCivil,
  fusoDaConta: Fuso,
  aPartirDe?: Instante,
  limite = LIMITE_DA_SEMANA,
  dias = 7,
) {
  const ends_before = somarDias(starts_on, dias);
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

/**
 * Repetição de uma série de origem externa, no formato iCalendar (RRULE, EXDATE e RDATE) em que
 * o Google a entrega sem expandir. Os eventos próprios continuam com `Repeticao`.
 */
export interface PontoDaSerie {
  /** "AAAA-MM-DD", no evento de dia inteiro. */
  dia: string | null;
  /** Data e hora, no evento com hora. Sem diferença de fuso escrita, vale a parede de `fuso`. */
  instante: string | null;
  fuso: string | null;
}

export interface SerieExterna {
  inicio: PontoDaSerie;
  /** Exclusivo no dia inteiro. */
  fim: PontoDaSerie;
  regras: readonly string[];
}

export interface OcorrenciaDaSerie {
  /** A ocorrência original: o instante, ou o dia civil no dia inteiro. Junta contas e exceções. */
  original: string;
  diaInteiro: boolean;
  inicio: Instante;
  fim: Instante;
}

export interface SerieExpandida {
  ocorrencias: OcorrenciaDaSerie[];
  /** Havia mais do que o teto, na janela pedida. */
  limitada: boolean;
  /** A repetição não pôde ser calculada: veio só a primeira vez, e a tela avisa. */
  regraDesconhecida: boolean;
}

/** Teto de períodos percorridos, para uma regra absurda não prender a leitura. */
const PERIODOS_NO_MAXIMO = 50_000;
const DIAS_DO_ICALENDAR = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const COM_DIFERENCA = /(?:Z|[+-]\d{2}:?\d{2})$/i;

interface RegraExterna {
  frequencia: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  intervalo: number;
  vezes: number | null;
  ate: string | null;
  porDia: { ordem: number | null; dia: number }[];
  porDiaDoMes: number[];
  porMes: number[];
  porPosicao: number[];
  comecoDaSemana: number;
}

function numeros(texto: string | undefined, maximo: number, negativos: boolean) {
  if (texto === undefined) return [];
  return texto.split(",").map((parte) => {
    const numero = Number(parte);
    const fora = !Number.isInteger(numero) || numero === 0 || Math.abs(numero) > maximo;
    if (fora || (numero < 0 && !negativos)) throw new RangeError("Regra desconhecida.");
    return numero;
  });
}

/** Nulo: a regra usa algo que este cálculo não cobre. Inventar datas seria pior que mostrar uma. */
function lerRegra(texto: string): RegraExterna | null {
  const partes = new Map<string, string>();
  for (const parte of texto.split(";")) {
    if (!parte) continue;
    const [nome = "", valor = ""] = parte.split("=");
    partes.set(nome.toUpperCase(), valor.toUpperCase());
  }
  const cobertas = "FREQ INTERVAL COUNT UNTIL BYDAY BYMONTHDAY BYMONTH BYSETPOS WKST".split(" ");
  if ([...partes.keys()].some((nome) => !cobertas.includes(nome))) return null;
  const frequencia = partes.get("FREQ");
  if (
    frequencia !== "DAILY" &&
    frequencia !== "WEEKLY" &&
    frequencia !== "MONTHLY" &&
    frequencia !== "YEARLY"
  )
    return null;
  const intervalo = Number(partes.get("INTERVAL") ?? 1);
  const vezes = partes.has("COUNT") ? Number(partes.get("COUNT")) : null;
  if (!Number.isInteger(intervalo) || intervalo < 1) return null;
  if (vezes !== null && (!Number.isInteger(vezes) || vezes < 1)) return null;
  const porDia = (partes.get("BYDAY")?.split(",") ?? []).map((parte) => {
    const achado = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(parte);
    if (!achado) throw new RangeError("Regra desconhecida.");
    return {
      ordem: achado[1] ? Number(achado[1]) : null,
      dia: DIAS_DO_ICALENDAR.indexOf(achado[2] ?? ""),
    };
  });
  const comecoDaSemana = DIAS_DO_ICALENDAR.indexOf(partes.get("WKST") ?? "MO");
  const regra: RegraExterna = {
    frequencia,
    intervalo,
    vezes,
    ate: partes.get("UNTIL") ?? null,
    porDia,
    porDiaDoMes: numeros(partes.get("BYMONTHDAY"), 31, true),
    porMes: numeros(partes.get("BYMONTH"), 12, false).sort((a, b) => a - b),
    porPosicao: numeros(partes.get("BYSETPOS"), 366, true),
    comecoDaSemana,
  };
  const comOrdem = porDia.some(({ ordem }) => ordem !== null);
  if (comecoDaSemana < 0) return null;
  if (frequencia === "DAILY" && (comOrdem || regra.porPosicao.length)) return null;
  if (frequencia === "WEEKLY" && (comOrdem || regra.porDiaDoMes.length)) return null;
  // Sem o mês, "o dia tal do ano" tem outro sentido.
  if (frequencia === "YEARLY" && !regra.porMes.length) {
    if (porDia.length || regra.porDiaDoMes.length) return null;
  }
  return regra;
}

/** "20260320", "20260320T100000" ou com "Z". Nulo para o que não é data. */
function lerDataDoIcalendar(texto: string, zona: Fuso) {
  const achado = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i.exec(texto.trim());
  if (!achado) return null;
  const [, ano, mes, numero, hora, minuto, segundo, utc] = achado;
  const dia = diaCivil(`${ano}-${mes}-${numero}`);
  if (hora === undefined) return { dia, momento: null };
  const momento = utc
    ? instante(`${dia}T${hora}:${minuto}:${segundo}Z`)
    : instanteDaParede(`${dia}T${hora}:${minuto}`, zona);
  return { dia, momento };
}

function zonaSegura(nome: string | null | undefined, reserva: Fuso): Fuso {
  if (!nome) return reserva;
  return fusoConhecido(nome);
}

function instanteDoPonto({ instante: texto, fuso }: PontoDaSerie, reserva: Fuso): Instante {
  if (!texto) throw new RangeError("Horário ausente.");
  if (COM_DIFERENCA.test(texto)) return instante(new Date(texto).toISOString());
  const momento = instanteDaParede(texto.slice(0, 19), zonaSegura(fuso, reserva));
  if (!momento) throw new RangeError("Horário inválido.");
  return momento;
}

/**
 * A chave da ocorrência original de uma instância (exceção) da série, igual à das ocorrências
 * expandidas. Nula para o que não dá para ler.
 */
export function chaveDaOcorrenciaOriginal(ponto: PontoDaSerie, fusoDaConta: Fuso): string | null {
  try {
    return ponto.dia ? diaCivil(ponto.dia) : instanteDoPonto(ponto, fusoDaConta);
  } catch {
    return null;
  }
}

const data = (ano: number, mes: number, numero: number) =>
  new Date(Date.UTC(ano, mes - 1, numero)).toISOString().slice(0, 10) as DiaCivil;
const emDias = (de: DiaCivil, ate: DiaCivil) =>
  Math.round((Date.parse(ate) - Date.parse(de)) / MILISSEGUNDOS_POR_DIA);

function diasDoMes(regra: RegraExterna, ano: number, mes: number, diaDoInicio: number) {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const todos = Array.from({ length: ultimo }, (_, indice) => data(ano, mes, indice + 1));
  const doMes = (numero: number) => todos[numero > 0 ? numero - 1 : ultimo + numero];
  if (regra.porDiaDoMes.length) {
    const dias = regra.porDiaDoMes.flatMap((numero) => doMes(numero) ?? []);
    if (!regra.porDia.length) return dias;
    return dias.filter((dia) => regra.porDia.some((aceito) => aceito.dia === diaDaSemana(dia)));
  }
  if (regra.porDia.length) {
    return regra.porDia.flatMap(({ ordem, dia }) => {
      const daSemana = todos.filter((candidato) => diaDaSemana(candidato) === dia);
      if (ordem === null) return daSemana;
      return daSemana[ordem > 0 ? ordem - 1 : daSemana.length + ordem] ?? [];
    });
  }
  return todos[diaDoInicio - 1] ? [todos[diaDoInicio - 1] as DiaCivil] : [];
}

/** O período de número `k` da regra: o primeiro dia dele e os dias em que a série cai. */
function periodo(regra: RegraExterna, inicio: DiaCivil, k: number) {
  const [ano = 0, mes = 0, numero = 0] = inicio.split("-").map(Number);
  const passo = k * regra.intervalo;
  const noMes = (dia: DiaCivil) =>
    !regra.porMes.length || regra.porMes.includes(Number(dia.slice(5, 7)));
  let primeiro: DiaCivil;
  let dias: DiaCivil[];
  if (regra.frequencia === "DAILY") {
    primeiro = somarDias(inicio, passo);
    const [, , doMes = 0] = primeiro.split("-").map(Number);
    const fim = new Date(
      Date.UTC(Number(primeiro.slice(0, 4)), Number(primeiro.slice(5, 7)), 0),
    ).getUTCDate();
    const passa =
      noMes(primeiro) &&
      (!regra.porDiaDoMes.length ||
        regra.porDiaDoMes.some((n) => (n > 0 ? n : fim + n + 1) === doMes)) &&
      (!regra.porDia.length || regra.porDia.some(({ dia }) => dia === diaDaSemana(primeiro)));
    dias = passa ? [primeiro] : [];
  } else if (regra.frequencia === "WEEKLY") {
    const recuo = (diaDaSemana(inicio) - regra.comecoDaSemana + 7) % 7;
    primeiro = somarDias(inicio, passo * 7 - recuo);
    const escolhidos = regra.porDia.length
      ? regra.porDia.map(({ dia }) => dia)
      : [diaDaSemana(inicio)];
    dias = escolhidos
      .map((dia) => somarDias(primeiro, (dia - regra.comecoDaSemana + 7) % 7))
      .filter(noMes);
  } else if (regra.frequencia === "MONTHLY") {
    primeiro = data(ano, mes + passo, 1);
    const [a = 0, m = 0] = primeiro.split("-").map(Number);
    dias = noMes(primeiro) ? diasDoMes(regra, a, m, numero) : [];
  } else {
    primeiro = data(ano + passo, 1, 1);
    const meses = regra.porMes.length ? regra.porMes : [mes];
    dias = meses.flatMap((m) => diasDoMes(regra, ano + passo, m, numero));
  }
  dias = [...new Set(dias)].sort();
  if (regra.porPosicao.length) {
    const posicoes = regra.porPosicao.flatMap((p) => dias[p > 0 ? p - 1 : dias.length + p] ?? []);
    dias = [...new Set(posicoes)].sort();
  }
  return { primeiro, dias };
}

/** Quantos períodos dá para pular até perto da janela, sem contar um a um. */
function periodosAntes(regra: RegraExterna, inicio: DiaCivil, desde: DiaCivil) {
  if (desde <= inicio) return 0;
  const meses =
    (Number(desde.slice(0, 4)) - Number(inicio.slice(0, 4))) * 12 +
    Number(desde.slice(5, 7)) -
    Number(inicio.slice(5, 7));
  const distancia = {
    DAILY: emDias(inicio, desde),
    WEEKLY: Math.floor(emDias(inicio, desde) / 7),
    MONTHLY: meses,
    YEARLY: Math.floor(meses / 12),
  }[regra.frequencia];
  return Math.max(0, Math.floor(distancia / regra.intervalo) - 1);
}

/**
 * As ocorrências de uma série que tocam a janela, sem as originais que têm instância própria
 * (mudada ou cancelada): essas instâncias são eventos completos, e quem chama as inclui. A hora é
 * a de parede no fuso da série, inclusive na virada do horário de verão. Nunca lança: o que não dá
 * para calcular vira a primeira vez só, marcada.
 */
export function expandirSerie(
  serie: SerieExterna,
  janela: { desde: Instante; ate: Instante; fusoDaConta: Fuso },
  {
    excecoes = [],
    limite = LIMITE_DA_SEMANA,
  }: { excecoes?: readonly PontoDaSerie[]; limite?: number } = {},
): SerieExpandida {
  const resultado: SerieExpandida = {
    ocorrencias: [],
    limitada: false,
    regraDesconhecida: false,
  };
  const { desde, ate, fusoDaConta } = janela;
  const diaInteiro = Boolean(serie.inicio.dia);
  let zona = fusoDaConta;
  try {
    zona = zonaSegura(serie.inicio.fuso, fusoDaConta);
  } catch {
    // Fuso desconhecido: a primeira vez ainda tem instante certo, as outras não.
    resultado.regraDesconhecida = true;
  }

  let primeira: OcorrenciaDaSerie;
  let paraODia: (dia: DiaCivil) => OcorrenciaDaSerie;
  let primeiroDia: DiaCivil;
  let duracao: number;
  try {
    if (diaInteiro) {
      primeiroDia = diaCivil(serie.inicio.dia as string);
      const dias = serie.fim.dia ? Math.max(1, emDias(primeiroDia, diaCivil(serie.fim.dia))) : 1;
      duracao = dias * MILISSEGUNDOS_POR_DIA;
      paraODia = (dia) => ({
        original: dia,
        diaInteiro: true,
        inicio: intervaloDoDia(dia, fusoDaConta).inicio,
        fim: intervaloDoDia(somarDias(dia, dias - 1), fusoDaConta).fim,
      });
      primeira = paraODia(primeiroDia);
    } else {
      const inicio = instanteDoPonto(serie.inicio, zona);
      duracao = Math.max(0, Date.parse(instanteDoPonto(serie.fim, zona)) - Date.parse(inicio));
      const [dia = "", hora = ""] = paredeDe(inicio, zona).split("T");
      primeiroDia = diaCivil(dia);
      const com = (comeco: Instante): OcorrenciaDaSerie => ({
        original: comeco,
        diaInteiro: false,
        inicio: comeco,
        fim: instante(new Date(Date.parse(comeco) + duracao).toISOString()),
      });
      paraODia = (quando) => com(instanteDaParede(`${quando}T${hora}`, zona) as Instante);
      primeira = com(inicio);
    }
  } catch {
    return { ...resultado, regraDesconhecida: true };
  }

  const fora = new Set(excecoes.flatMap((ponto) => chaveDaOcorrenciaOriginal(ponto, zona) ?? []));
  const guardar = (oc: OcorrenciaDaSerie) => {
    if (fora.has(oc.original) || oc.inicio >= ate || (oc.fim <= desde && oc.inicio < desde)) {
      return true;
    }
    if (resultado.ocorrencias.length >= limite) {
      resultado.limitada = true;
      return false;
    }
    resultado.ocorrencias.push(oc);
    return true;
  };

  const regras: RegraExterna[] = [];
  const extras: DiaCivil[] = [];
  const momentosExtras: Instante[] = [];
  try {
    for (const linha of serie.regras) {
      const [, nome = "", parametros = "", valor = ""] =
        /^([A-Z]+)((?:;[^:]*)?):(.*)$/i.exec(linha.trim()) ?? [];
      const tipo = nome.toUpperCase();
      if (tipo === "RRULE") {
        const regra = lerRegra(valor);
        if (!regra) resultado.regraDesconhecida = true;
        else regras.push(regra);
        continue;
      }
      if (tipo !== "EXDATE" && tipo !== "RDATE") {
        resultado.regraDesconhecida = true;
        continue;
      }
      const zonaDaLinha = zonaSegura(/TZID=([^;:]+)/i.exec(parametros)?.[1], zona);
      for (const texto of valor.split(",")) {
        const lida = lerDataDoIcalendar(texto, zonaDaLinha);
        if (!lida) {
          resultado.regraDesconhecida = true;
        } else if (tipo === "EXDATE") {
          fora.add(lida.momento && !diaInteiro ? lida.momento : lida.dia);
          // Data sem hora numa série com hora tira o dia inteiro dela.
          if (!lida.momento && !diaInteiro) fora.add(paraODia(lida.dia).original);
        } else if (diaInteiro) extras.push(lida.dia);
        else if (lida.momento) momentosExtras.push(lida.momento);
        else extras.push(lida.dia);
      }
    }
  } catch {
    resultado.regraDesconhecida = true;
  }

  if (resultado.regraDesconhecida) {
    guardar(primeira);
    return resultado;
  }

  try {
    const vistas = new Set<string>();
    const unica = (oc: OcorrenciaDaSerie) => {
      if (vistas.has(oc.original)) return true;
      vistas.add(oc.original);
      return guardar(oc);
    };
    unica(primeira);
    for (const dia of extras) unica(paraODia(dia));
    for (const momento of momentosExtras) {
      const fim = instante(new Date(Date.parse(momento) + duracao).toISOString());
      unica({ original: momento, diaInteiro: false, inicio: momento, fim });
    }

    // Folga de dois dias: cobre a diferença entre o fuso da série e o da janela.
    const desdeDia = somarDias(
      diaCivilDe(instante(new Date(Date.parse(desde) - duracao).toISOString()), zona),
      -2,
    );
    const ateDia = somarDias(diaCivilDe(ate, zona), 2);
    for (const regra of regras) {
      const limiteFinal = regra.ate ? lerDataDoIcalendar(regra.ate, zona) : null;
      if (regra.ate && !limiteFinal) {
        resultado.regraDesconhecida = true;
        continue;
      }
      const depoisDoFim = (oc: OcorrenciaDaSerie, dia: DiaCivil) => {
        if (!limiteFinal) return false;
        return limiteFinal.momento && !diaInteiro
          ? oc.inicio > limiteFinal.momento
          : dia > limiteFinal.dia;
      };
      // Contando as vezes, é preciso passar por todas; sem contagem, pula para perto da janela.
      const comeco = regra.vezes === null ? periodosAntes(regra, primeiroDia, desdeDia) : 0;
      let feitas = 1;
      periodos: for (let k = comeco; ; k++) {
        if (k - comeco >= PERIODOS_NO_MAXIMO) {
          resultado.limitada = true;
          break;
        }
        const { primeiro, dias } = periodo(regra, primeiroDia, k);
        if (primeiro > ateDia) break;
        for (const dia of dias) {
          if (dia <= primeiroDia) continue;
          if (regra.vezes !== null && ++feitas > regra.vezes) break periodos;
          if (limiteFinal && dia > somarDias(limiteFinal.dia, 1)) break periodos;
          if (dia < desdeDia) continue;
          if (dia > ateDia) break periodos;
          const oc = paraODia(dia);
          if (depoisDoFim(oc, dia)) break periodos;
          if (!unica(oc)) break periodos;
        }
      }
    }
  } catch {
    // Data fora do calendário no meio do caminho: fica o que já saiu, marcado.
    resultado.regraDesconhecida = true;
  }
  resultado.ocorrencias.sort((a, b) => a.inicio.localeCompare(b.inicio));
  return resultado;
}

/** Um evento de calendário conectado, como a porta de Conexões o entrega. */
export interface EventoDeConta {
  conexao: string;
  calendario: string;
  externo: string;
  identificadorDaReuniao: string | null;
  titulo: string | null;
  cancelado: boolean;
  /** A resposta da pessoa no provedor. Nula: o evento não tem lista de convidados. */
  resposta: string | null;
  inicio: PontoDaSerie;
  fim: PontoDaSerie;
  /** O identificador externo da série, na instância mudada ou cancelada. */
  serie: string | null;
  original: PontoDaSerie | null;
  regras: readonly string[];
  mudadoEm: string;
}

export interface CompromissoDeConvite {
  /** Estável entre contas: o identificador da reunião mais a ocorrência original. */
  chave: string;
  inicio: Instante;
  titulo: string | null;
}

const RESPOSTAS: Record<string, OrigemDeConvite["resposta"]> = {
  accepted: "aceito",
  tentative: "talvez",
  needsAction: "sem_resposta",
  declined: "recusado",
};

/**
 * Os compromissos com hora, vindos das contas, que começam depois de `desde` e até `ate`. O mesmo
 * convite em duas contas é um só; some o recusado em todas, o cancelado e o de dia inteiro. Se as
 * contas discordam da hora, vale a origem mudada por último.
 */
export function compromissosDosConvites(
  eventos: readonly EventoDeConta[],
  janela: { desde: Instante; ate: Instante; fusoDaConta: Fuso },
): CompromissoDeConvite[] {
  const excecoes = new Map<string, PontoDaSerie[]>();
  for (const { calendario, serie, original } of eventos) {
    if (!serie || !original) continue;
    const chave = JSON.stringify([calendario, serie]);
    excecoes.set(chave, [...(excecoes.get(chave) ?? []), original]);
  }
  type Origem = OrigemDeConvite & { inicio: Instante; titulo: string | null; mudadoEm: string };
  const origens = eventos.flatMap((evento): Origem[] => {
    if (evento.cancelado || !evento.inicio.instante) return [];
    const comum = {
      conexao: evento.conexao,
      evento: JSON.stringify([evento.calendario, evento.externo]),
      identificadorDaReuniao: evento.identificadorDaReuniao,
      cancelado: false,
      resposta: RESPOSTAS[evento.resposta ?? "accepted"] ?? "sem_resposta",
      titulo: evento.titulo,
      mudadoEm: evento.mudadoEm,
    };
    if (evento.regras.length) {
      const doEvento = excecoes.get(JSON.stringify([evento.calendario, evento.externo]));
      return expandirSerie(
        { inicio: evento.inicio, fim: evento.fim, regras: evento.regras },
        janela,
        { excecoes: doEvento ?? [] },
      ).ocorrencias.map(({ original, inicio }) => ({
        ...comum,
        ocorrenciaOriginal: original,
        inicio,
      }));
    }
    const inicio = chaveDaOcorrenciaOriginal(evento.inicio, janela.fusoDaConta);
    if (!inicio) return [];
    const original = evento.original
      ? chaveDaOcorrenciaOriginal(evento.original, janela.fusoDaConta)
      : "unico";
    return [{ ...comum, ocorrenciaOriginal: original, inicio: inicio as Instante }];
  });

  return juntarConvites(origens).flatMap((grupo) => {
    if (grupo.resposta === "recusado") return [];
    const [escolhida] = grupo.origens
      .filter(({ resposta }) => resposta !== "recusado")
      .sort((a, b) => b.mudadoEm.localeCompare(a.mudadoEm));
    if (!escolhida) return [];
    const { inicio, titulo, identificadorDaReuniao, ocorrenciaOriginal, evento } = escolhida;
    if (inicio <= janela.desde || inicio > janela.ate) return [];
    const chave =
      identificadorDaReuniao?.trim() && ocorrenciaOriginal
        ? JSON.stringify([identificadorDaReuniao, ocorrenciaOriginal])
        : JSON.stringify([evento, ocorrenciaOriginal]);
    return [{ chave, inicio, titulo }];
  });
}

/** Campos que a pessoa pode propor mudar; a origem conserva todos os demais. */
export interface CamposDoEventoExterno {
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  location: string | null;
  description: string | null;
}

export function camposAlteradosNoEventoExterno(
  antes: CamposDoEventoExterno,
  depois: CamposDoEventoExterno,
): { field: string; before: string | null; after: string | null }[] {
  const campos = ["title", "start", "end", "all_day", "location", "description"] as const;
  const texto = (valor: string | boolean | null) =>
    typeof valor === "boolean" ? String(valor) : valor;
  return campos.flatMap((field) =>
    antes[field] === depois[field]
      ? []
      : [{ field, before: texto(antes[field]), after: texto(depois[field]) }],
  );
}

/** As duas permissões são independentes: agenda própria e direito de alterar o evento. */
export function motivoDeBloqueioDoEventoExterno(permissoes: {
  agendaPropria: boolean;
  organiza: boolean;
  convidadosPodemMudar: boolean;
}): string | null {
  if (!permissoes.agendaPropria) return "Esta agenda é de outra pessoa";
  if (!permissoes.organiza && !permissoes.convidadosPodemMudar)
    return "Só quem organiza pode mudar";
  return null;
}

/** Só uma organizadora elegível dispensa a escolha explícita de conta. */
export function contaOrganizadoraUnica(
  origens: readonly { id: string; organiza: boolean; podeAlterar: boolean }[],
): string | null {
  const organizadoras = origens.filter((origem) => origem.organiza && origem.podeAlterar);
  return organizadoras.length === 1 ? (organizadoras[0]?.id ?? null) : null;
}

/** A etapa de conferência não supõe envio de avisos nem alcance de série. */
export function podeConferirAlteracaoExterna(escolha: {
  conta: string | null;
  calendario: string | null;
  mudou: boolean;
  serie: boolean;
  avisar: boolean | null;
  alcance: "este" | "todos" | null;
}): boolean {
  return Boolean(
    escolha.conta &&
      escolha.calendario &&
      escolha.mudou &&
      escolha.avisar !== null &&
      (!escolha.serie || escolha.alcance !== null),
  );
}

/**
 * Um compromisso com hora no relógio da conta: o dia, o minuto do dia e quanto dura. Nulo no dia
 * inteiro.
 */
export function horarioNoRelogio(schedule: Horario, fusoDaConta: Fuso) {
  if (schedule.time === null) return null;
  const parede = paredeDe(intervaloDoHorario(schedule, fusoDaConta).starts_at, fusoDaConta);
  return {
    data: diaCivil(parede.slice(0, 10)),
    inicio: Number(parede.slice(11, 13)) * 60 + Number(parede.slice(14, 16)),
    minutos: schedule.duration_minutes,
  };
}

export interface PeriodoOcupado {
  data: DiaCivil;
  /** Minutos desde a meia-noite, no relógio da conta. */
  inicio: number;
  fim: number;
}

/**
 * Os intervalos partidos por dia civil da conta, para quem precisa saber o que já está tomado.
 * Só entra o que cai em `de` ou depois e antes de `ate`.
 */
export function periodosOcupados(
  intervalos: Iterable<{ starts_at: string; ends_at: string }>,
  fusoDaConta: Fuso,
  de: DiaCivil,
  ate: DiaCivil,
): PeriodoOcupado[] {
  const periodos: PeriodoOcupado[] = [];
  const noRelogio = (momento: string) => {
    const parede = paredeDe(instante(momento), fusoDaConta);
    return {
      data: diaCivil(parede.slice(0, 10)),
      minuto: Number(parede.slice(11, 13)) * 60 + Number(parede.slice(14, 16)),
    };
  };
  for (const { starts_at, ends_at } of intervalos) {
    const comeco = noRelogio(starts_at);
    const termino = noRelogio(ends_at);
    for (let data = comeco.data; data <= termino.data && data < ate; data = somarDias(data, 1)) {
      const inicio = data === comeco.data ? comeco.minuto : 0;
      const fim = data === termino.data ? termino.minuto : 24 * 60;
      if (data >= de && fim > inicio) periodos.push({ data, inicio, fim });
    }
  }
  return periodos.sort((a, b) => a.data.localeCompare(b.data) || a.inicio - b.inicio);
}

/** Uma ocorrência de uma origem específica; não junta convites de calendários diferentes. */
export interface OcorrenciaParaTranscricao {
  calendario: string;
  chave: string;
  versao: string;
  titulo: string | null;
  inicio: Instante;
  fim: Instante;
}

/** Expande somente ocorrências identificáveis; regra desconhecida nunca autoriza envio. */
export function ocorrenciasParaTranscricao(
  eventos: readonly EventoDeConta[],
  janela: { desde: Instante; ate: Instante; fusoDaConta: Fuso },
): OcorrenciaParaTranscricao[] {
  const excecoes = new Map<string, PontoDaSerie[]>();
  for (const evento of eventos) {
    if (!evento.serie || !evento.original) continue;
    const chave = JSON.stringify([evento.calendario, evento.serie]);
    excecoes.set(chave, [...(excecoes.get(chave) ?? []), evento.original]);
  }
  const resultado: OcorrenciaParaTranscricao[] = [];
  for (const evento of eventos) {
    if (
      evento.cancelado ||
      evento.resposta === "declined" ||
      !evento.inicio.instante ||
      !evento.fim.instante ||
      !evento.mudadoEm
    )
      continue;
    const serie = evento.serie ?? evento.externo;
    const guardar = (original: string, inicio: Instante, fim: Instante) => {
      if (inicio > janela.ate || fim <= janela.desde || fim <= inicio) return;
      resultado.push({
        calendario: evento.calendario,
        chave: JSON.stringify([serie, original]),
        versao: evento.mudadoEm,
        titulo: evento.titulo,
        inicio,
        fim,
      });
    };
    if (evento.regras.length) {
      const projetada = expandirSerie(
        { inicio: evento.inicio, fim: evento.fim, regras: evento.regras },
        janela,
        { excecoes: excecoes.get(JSON.stringify([evento.calendario, evento.externo])) ?? [] },
      );
      if (projetada.regraDesconhecida || projetada.limitada)
        throw new Error("Não foi possível conferir a série do calendário.");
      for (const ocorrencia of projetada.ocorrencias) {
        if (!ocorrencia.diaInteiro) guardar(ocorrencia.original, ocorrencia.inicio, ocorrencia.fim);
      }
      continue;
    }
    const original = evento.original
      ? chaveDaOcorrenciaOriginal(evento.original, janela.fusoDaConta)
      : "unico";
    if (!original) continue;
    try {
      guardar(original, instante(evento.inicio.instante), instante(evento.fim.instante));
    } catch {
      // A origem inconsistente não pode autorizar um envio.
    }
  }
  return resultado.sort((a, b) => a.inicio.localeCompare(b.inicio));
}
