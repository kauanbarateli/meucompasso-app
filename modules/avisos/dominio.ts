/**
 * Regras puras dos avisos: quando cada um toca, o que muda quando o item ou o fuso muda, e o que
 * aparece na central. Tudo chega por parâmetro, inclusive a hora.
 */
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
  instanteDaParede,
  somarDias,
} from "@app/base/tempo";

export const ANTECEDENCIAS = ["na_hora", "10_minutos", "1_hora", "1_dia"] as const;
export type Antecedencia = (typeof ANTECEDENCIAS)[number];

/** Antes de um compromisso: a preferência geral e a escolha de um evento próprio. */
export const ANTECEDENCIAS_DE_COMPROMISSO = [
  "5_minutos",
  "10_minutos",
  "15_minutos",
  "30_minutos",
] as const;
export type AntecedenciaDeCompromisso = (typeof ANTECEDENCIAS_DE_COMPROMISSO)[number];
/** A antecedência de quem nunca mexeu: o aviso começa ligado. */
export const ANTECEDENCIA_DE_PARTIDA: AntecedenciaDeCompromisso = "10_minutos";
/** Até onde se marca aviso de compromisso. Uma série não enche a central de meses à frente. */
export const HORIZONTE_DE_COMPROMISSOS_MS = 48 * 60 * 60_000;
/** `padrao`: o evento próprio voltou a seguir a preferência geral. */
export type AntecedenciaGravada = Antecedencia | AntecedenciaDeCompromisso | "padrao";

export const ADIAMENTOS = ["10_minutos", "1_hora", "amanha_9h"] as const;
export type Adiamento = (typeof ADIAMENTOS)[number];

/** A hora de partida do aviso de um item sem hora. */
export const HORA_DE_PARTIDA = "09:00";
export const DIAS_DE_HISTORICO = 90;
/** Até aqui, tocar depois da hora não é atraso que se conte à pessoa. */
export const TOLERANCIA_DE_ATRASO_MS = 5 * 60_000;

const MINUTO = 60_000;
const RECUO_MS = { na_hora: 0, "10_minutos": 10 * MINUTO, "1_hora": 60 * MINUTO } as const;

/** O que o aviso precisa saber do item acompanhado. */
export interface Item {
  prazo: DiaCivil | null;
  /** "HH:MM". Sem ela, vale a hora que a pessoa escolheu para o aviso. */
  hora: string | null;
  /** Falso: concluído, pausado, cancelado ou excluído. */
  ativo: boolean;
  mudadoEm: Instante;
}

/** O que a pessoa pediu para um item: a distância até o prazo, e não um momento. */
export interface Escolha {
  /** Nula: a pessoa tirou o aviso. */
  antecedencia: AntecedenciaGravada | null;
  hora: string | null;
  definidaEm: Instante;
}

/** A preferência da pessoa para um tipo de aviso. */
export interface Preferencia {
  desligado: boolean;
  /** Nulo: nunca mudou. */
  mudadoEm: Instante | null;
}

export interface Aviso {
  /** A ocorrência, pelo relógio de parede. O fuso muda o instante, e não a marca. */
  marca: string;
  horario: Instante;
  adiadoAte: Instante | null;
  tocadoEm: Instante | null;
  vistoEm: Instante | null;
  cancelado: boolean;
}

export function marcaDoAviso(item: Item, escolha: Escolha): string | null {
  if (!item.prazo || !escolha.antecedencia) return null;
  return `${item.prazo}T${item.hora ?? escolha.hora ?? HORA_DE_PARTIDA}|${escolha.antecedencia}`;
}

/**
 * O instante da marca no fuso. Hora que o relógio pula avança o tamanho do salto; hora que se
 * repete usa a primeira vez. "Um dia antes" é a mesma hora no dia anterior do calendário; as
 * outras antecedências são tempo corrido.
 */
export function horarioDaMarca(marca: string, fuso: Fuso): Instante {
  const [parede = "", antecedencia = ""] = marca.split("|");
  const [dia = "", hora = ""] = parede.split("T");
  const noDia: DiaCivil = antecedencia === "1_dia" ? somarDias(diaCivil(dia), -1) : diaCivil(dia);
  const base = instanteDaParede(`${noDia}T${hora}`, fuso);
  if (!base) throw new RangeError("Horário de aviso inválido.");
  const recuo = RECUO_MS[antecedencia as keyof typeof RECUO_MS] ?? 0;
  return instante(new Date(Date.parse(base) - recuo).toISOString());
}

/** Quando o aviso deve tocar agora. O horário original continua em `horario`. */
export const devidoEm = (aviso: Pick<Aviso, "horario" | "adiadoAte">) =>
  aviso.adiadoAte ?? aviso.horario;

/** Vencida a hora, o aviso conta como tocado mesmo antes de a fila chegar a ele. */
export const jaTocou = (aviso: Aviso, agora: Instante) =>
  aviso.tocadoEm !== null || devidoEm(aviso) <= agora;

export function atrasado(aviso: Aviso, agora: Instante): boolean {
  if (!jaTocou(aviso, agora)) return false;
  return (
    Date.parse(aviso.tocadoEm ?? agora) - Date.parse(devidoEm(aviso)) > TOLERANCIA_DE_ATRASO_MS
  );
}

export interface Plano {
  criar: { marca: string; horario: Instante } | null;
  /** Os que ganham instante novo, pelo fuso, e os cancelados que voltam. */
  marcar: { marca: string; horario: Instante }[];
  cancelar: string[];
}

/** O mais recente dos momentos em que algo mudou. */
const desdeQuando = (...momentos: (Instante | null | undefined)[]) =>
  momentos.reduce<Instante | null>(
    (maior, momento) => (momento && (!maior || momento > maior) ? momento : maior),
    null,
  );

/**
 * O que fazer com os avisos de um item, pelo estado de agora. Vale depois de qualquer mudança e
 * também na hora de tocar: o que foi agendado não é prova de nada. Repetir não muda o resultado,
 * porque a fila pode entregar a mesma mudança mais de uma vez, ou fora de ordem.
 */
export function planejar({
  item,
  escolha,
  preferencia,
  avisos,
  fuso,
  agora,
}: {
  item: Item | null;
  escolha: Escolha | null;
  preferencia: Preferencia;
  avisos: readonly Aviso[];
  fuso: Fuso;
  agora: Instante;
}): Plano {
  const desejada =
    !preferencia.desligado && item?.ativo && escolha ? marcaDoAviso(item, escolha) : null;
  const desde = desdeQuando(item?.mudadoEm, escolha?.definidaEm, preferencia.mudadoEm);
  const plano: Plano = { criar: null, marcar: [], cancelar: [] };
  for (const aviso of avisos) {
    // O que foi registrado como tocado, ou que a pessoa viu, é história.
    if (aviso.cancelado || aviso.tocadoEm || aviso.vistoEm) continue;
    const devido = devidoEm(aviso);
    if (aviso.marca !== desejada) {
      // A fila pode estar atrasada: conta se a mudança veio antes da hora, e não quando ela é lida.
      if (devido > agora || !desde || desde < devido) plano.cancelar.push(aviso.marca);
    } else if (!aviso.adiadoAte) {
      const horario = horarioDaMarca(aviso.marca, fuso);
      // Se a hora nova já passou, toca já; se ainda não chegou, espera, mesmo vencida a antiga.
      if (horario !== aviso.horario && (devido > agora || horario > agora)) {
        plano.marcar.push({ marca: aviso.marca, horario });
      }
    }
  }
  if (!desejada) return plano;

  const horario = horarioDaMarca(desejada, fuso);
  const existente = avisos.find((aviso) => aviso.marca === desejada);
  if (existente) {
    if (existente.cancelado && horario > agora) plano.marcar.push({ marca: desejada, horario });
    return plano;
  }
  // Não se avisa do que já tinha passado quando a pessoa pediu ou mudou algo. Atraso da fila não
  // entra aqui: a hora pedida é posterior ao pedido, e o aviso nasce atrasado.
  if (!desde || horario >= desde) plano.criar = { marca: desejada, horario };
  return plano;
}

/** Uma ocorrência com hora, já juntada entre contas, que ainda pode avisar. */
export interface Compromisso {
  /** O mesmo para o mesmo compromisso e a mesma ocorrência, venha de que conta vier. */
  item: string;
  inicio: Instante;
  /** Nula: este evento próprio ficou sem aviso. */
  antecedencia: AntecedenciaDeCompromisso | null;
}

/** A marca prende o aviso ao começo, e não à antecedência: trocar esta não repete o aviso. */
export const marcaDoCompromisso = (inicio: Instante) => `${inicio}|inicio`;
export const comecoDaMarca = (marca: string) => marca.slice(0, marca.indexOf("|")) as Instante;

const MINUTOS_ANTES: Record<AntecedenciaDeCompromisso, number> = {
  "5_minutos": 5,
  "10_minutos": 10,
  "15_minutos": 15,
  "30_minutos": 30,
};

interface Marcacao {
  item: string;
  marca: string;
  horario: Instante;
}

/**
 * O que fazer com os avisos de compromisso, pelo retrato de agora. `compromissos` traz tudo o que
 * começa daqui até o horizonte: o que não está nele (cancelado, recusado, movido, apagado ou de
 * conta desconectada) perde o aviso que ainda não tocou.
 */
export function planejarCompromissos({
  compromissos,
  avisos,
  preferencia,
  agora,
}: {
  compromissos: readonly Compromisso[];
  avisos: readonly (Aviso & { item: string })[];
  preferencia: Preferencia;
  agora: Instante;
}) {
  const desejados = new Map<string, Marcacao>();
  for (const { item, inicio, antecedencia } of preferencia.desligado ? [] : compromissos) {
    // Compromisso que já começou não gera aviso atrasado.
    if (!antecedencia || inicio <= agora) continue;
    const horario = instante(
      new Date(Date.parse(inicio) - MINUTOS_ANTES[antecedencia] * MINUTO).toISOString(),
    );
    desejados.set(item, { item, marca: marcaDoCompromisso(inicio), horario });
  }

  const criar: Marcacao[] = [];
  const marcar: Marcacao[] = [];
  const cancelar: { item: string; marca: string }[] = [];
  for (const aviso of avisos) {
    // O que tocou ou foi visto é história.
    if (aviso.cancelado || aviso.tocadoEm || aviso.vistoEm) continue;
    const desejado = desejados.get(aviso.item);
    if (desejado?.marca !== aviso.marca) {
      // Quem adiou pediu para ser lembrado mesmo com o compromisso já começado.
      if (aviso.adiadoAte && !preferencia.desligado && comecoDaMarca(aviso.marca) <= agora) {
        continue;
      }
      cancelar.push({ item: aviso.item, marca: aviso.marca });
    } else if (!aviso.adiadoAte && desejado.horario !== aviso.horario) marcar.push(desejado);
  }
  for (const desejado of desejados.values()) {
    const existente = avisos.find(
      ({ item, marca }) => item === desejado.item && marca === desejado.marca,
    );
    if (!existente) criar.push(desejado);
    else if (existente.cancelado && !existente.tocadoEm) marcar.push(desejado);
  }
  return { criar, marcar, cancelar };
}

/** Na hora de tocar, com o plano já aplicado: o que continua de pé e venceu, toca. */
export const podeTocar = (aviso: Aviso, agora: Instante) =>
  !aviso.cancelado && !aviso.tocadoEm && devidoEm(aviso) <= agora;

export function adiar(opcao: Adiamento, agora: Instante, fuso: Fuso): Instante {
  if (opcao === "amanha_9h") {
    const amanha = somarDias(diaCivilDe(agora, fuso), 1);
    return instanteDaParede(`${amanha}T${HORA_DE_PARTIDA}`, fuso) as Instante;
  }
  return instante(new Date(Date.parse(agora) + RECUO_MS[opcao]).toISOString());
}

/** Próximos pela ordem em que vão tocar; histórico do mais novo para o mais antigo. */
export function central<A extends Aviso>(avisos: readonly A[], agora: Instante) {
  const corte = instante(
    new Date(Date.parse(agora) - DIAS_DE_HISTORICO * 24 * 60 * MINUTO).toISOString(),
  );
  const vivos = avisos.filter((aviso) => !aviso.cancelado);
  const proximos = vivos
    .filter((aviso) => !jaTocou(aviso, agora))
    .sort((a, b) => devidoEm(a).localeCompare(devidoEm(b)));
  const historico = vivos
    .filter((aviso) => jaTocou(aviso, agora) && devidoEm(aviso) >= corte)
    .sort((a, b) => devidoEm(b).localeCompare(devidoEm(a)));
  return { proximos, historico, naoVistos: historico.filter((aviso) => !aviso.vistoEm).length };
}

/** A prévia da troca de fuso: o que ainda vai tocar, com o instante de agora e o de depois. */
export function previaDoFuso<A extends Aviso>(avisos: readonly A[], novo: Fuso, agora: Instante) {
  return central(avisos, agora).proximos.map((aviso) => ({
    aviso,
    antes: devidoEm(aviso),
    // O compromisso é um instante marcado: o fuso da conta não o muda.
    depois:
      aviso.adiadoAte ??
      (aviso.marca.endsWith("|inicio") ? aviso.horario : horarioDaMarca(aviso.marca, novo)),
  }));
}
