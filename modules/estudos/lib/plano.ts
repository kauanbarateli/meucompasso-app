/**
 * Regras do plano de estudos: o que entra, o que fica quando se replaneja, o que sai quando o
 * plano sai e o que mudou de uma prévia para outra. Puras: a agenda chega por parâmetro.
 */
import type { DiaCivil } from "@app/base/tempo";
import { type Mantida, type PedidoDePlano, SESSAO_MINIMA, type Sessao } from "./distribuicao.ts";
import type { PlanoGuardado } from "./plano-contrato.ts";

/** Uma sessão que o plano já pôs na agenda, com o horário em que está agora. */
export interface SessaoDoPlano extends Mantida {
  /** O compromisso dela na agenda. */
  id: string;
  fixada: boolean;
}

export interface Momento {
  hoje: DiaCivil;
  /** Minutos desde a meia-noite, no relógio da conta. */
  agora: number;
}

export interface AulaDoPlano {
  id: string;
  name: string;
  minutes: number;
  completed: boolean;
}

/** As aulas não concluídas que a pessoa não tirou, na ordem da matéria. */
export const conteudoDoPlano = (
  aulas: readonly AulaDoPlano[],
  tiradas: ReadonlySet<string>,
  estudado: ReadonlyMap<string, number> = new Map(),
) =>
  aulas
    .filter((aula) => !aula.completed && !tiradas.has(aula.id))
    .map(({ id, minutes }) => ({ id, minutos: Math.max(0, minutes - (estudado.get(id) ?? 0)) }))
    .filter(({ minutos }) => minutos > 0);

const porVir = ({ data, inicio, minutos }: Mantida, { hoje, agora }: Momento) =>
  data > hoje || (data === hoje && inicio + minutos > agora);

/**
 * No replanejamento fica o que está fixado e ainda por vir, e sai o resto do que está por vir. O
 * que já passou continua na agenda como história. Sem registro do que foi estudado, o que vale
 * como feito é a aula concluída; a revisão do fim que já passou só conta quando não resta aula.
 */
export function replanejar(
  sessoes: readonly SessaoDoPlano[],
  momento: Momento,
  restamAulas: boolean,
  concluida?: ReadonlySet<string>,
  minutosReaisHoje?: number,
) {
  const mantidas: SessaoDoPlano[] = [];
  const retiradas: SessaoDoPlano[] = [];
  let usadoHoje = minutosReaisHoje ?? 0;
  for (const sessao of sessoes) {
    if (concluida?.has(sessao.id)) continue;
    if (porVir(sessao, momento)) (sessao.fixada ? mantidas : retiradas).push(sessao);
    else if (sessao.tipo === "revisao_fim" && !restamAulas) mantidas.push(sessao);
    else if (minutosReaisHoje === undefined && sessao.data === momento.hoje)
      usadoHoje += sessao.minutos;
  }
  return { mantidas, retiradas, usadoHoje };
}

/** Remover o plano tira o que está por vir e não se concluiu. */
export const sessoesQueSaemComOPlano = (
  sessoes: readonly SessaoDoPlano[],
  momento: Momento,
  concluidas: ReadonlySet<string>,
) =>
  sessoes.filter(
    (sessao) => porVir(sessao, momento) && !(sessao.aulaId && concluidas.has(sessao.aulaId)),
  );

/**
 * A prévia ainda vale? Confere cada sessão contra a agenda de agora, sem refazer a conta: o
 * relógio andar alguns minutos não desmarca o que continua livre.
 */
export function previaAindaVale(pedido: PedidoDePlano, sessoes: readonly Mantida[]) {
  const porDia = new Map<string, number>([[pedido.hoje, pedido.usadoHoje ?? 0]]);
  for (const { data, minutos } of pedido.mantidas)
    porDia.set(data, (porDia.get(data) ?? 0) + minutos);
  const tomados = [
    ...pedido.ocupados,
    ...pedido.mantidas.map(({ data, inicio, minutos }) => ({
      data,
      inicio,
      fim: inicio + minutos,
    })),
  ];
  for (const { data, inicio, minutos } of [...sessoes].sort((a, b) => a.inicio - b.inicio)) {
    const fim = inicio + minutos;
    const total = (porDia.get(data) ?? 0) + minutos;
    porDia.set(data, total);
    if (
      minutos < SESSAO_MINIMA ||
      total > pedido.minutosPorDia ||
      data < pedido.hoje ||
      data >= pedido.prova ||
      (data === pedido.hoje && inicio < pedido.agora) ||
      !pedido.dias.includes(new Date(`${data}T00:00:00Z`).getUTCDay()) ||
      inicio < pedido.faixa.inicio ||
      fim > pedido.faixa.fim ||
      tomados.some((outro) => outro.data === data && inicio < outro.fim && fim > outro.inicio)
    )
      return false;
    tomados.push({ data, inicio, fim });
  }
  return true;
}

const marca = ({ data, inicio, minutos, tipo, aulaId }: Mantida) =>
  [data, inicio, minutos, tipo, aulaId ?? ""].join("~");

/** O que saiu e o que entrou de uma prévia para a outra, para a tela dizer o que mudou. */
export function mudancasDaPrevia<T extends Mantida>(antes: readonly T[], depois: readonly T[]) {
  const eram = new Set(antes.map(marca));
  const sao = new Set(depois.map(marca));
  return {
    sairam: antes.filter((sessao) => !sao.has(marca(sessao))),
    entraram: depois.filter((sessao) => !eram.has(marca(sessao))),
  };
}

/**
 * Excluir o curso tira só o que está por vir e não foi fixado. O fixado por vir fica na agenda, e
 * a confirmação avisa; o que passou também fica.
 */
export function sessoesNaExclusaoDoCurso(sessoes: readonly SessaoDoPlano[], momento: Momento) {
  const vindo = sessoes.filter((sessao) => porVir(sessao, momento));
  return {
    saem: vindo.filter((sessao) => !sessao.fixada),
    ficam: vindo.filter((sessao) => sessao.fixada),
  };
}

/** Onde uma sessão está e para onde vai; sem destino quando o conteúdo já não pede outra. */
export interface Troca {
  antes: SessaoDoPlano;
  depois: Mantida | null;
  /** A pessoa a moveu na agenda, sem fixar: o horário de agora não é o que o plano deu. */
  movida: boolean;
}

/**
 * O que o replanejamento troca, para a prévia mostrar antes: cada sessão que sai é pareada, na
 * ordem do horário, com uma nova do mesmo conteúdo. A movida à mão aparece mesmo quando a nova
 * cai onde a pessoa a pôs; a que não muda em nada fica de fora.
 */
export function trocasDoReplanejamento(
  retiradas: readonly SessaoDoPlano[],
  novas: readonly Mantida[],
  dadas: ReadonlyMap<string, Pick<Mantida, "data" | "inicio" | "minutos">>,
): { trocas: Troca[]; acrescentadas: Mantida[] } {
  const emOrdem = (a: Mantida, b: Mantida) => a.data.localeCompare(b.data) || a.inicio - b.inicio;
  const sobram = [...novas].sort(emOrdem);
  const trocas = [...retiradas].sort(emOrdem).flatMap((antes): Troca[] => {
    const posicao = sobram.findIndex(
      (nova) => nova.tipo === antes.tipo && nova.aulaId === antes.aulaId,
    );
    const depois = posicao < 0 ? null : (sobram.splice(posicao, 1)[0] ?? null);
    const dada = dadas.get(antes.id);
    const movida = Boolean(dada && (dada.data !== antes.data || dada.inicio !== antes.inicio));
    if (depois && !movida && marca(depois) === marca(antes)) return [];
    return [{ antes, depois, movida }];
  });
  return { trocas, acrescentadas: sobram };
}

/** O plano como a tela o mostra: as sessões no horário de agora, em ordem. */
export function planoNaTela(
  version: number,
  { sessions, ...janela }: PlanoGuardado,
  noRelogio: readonly SessaoDoPlano[],
) {
  const partes = new Map(sessions.map((sessao) => [sessao.id, sessao]));
  return {
    version,
    ...janela,
    sessions: [...noRelogio]
      .sort((a, b) => a.data.localeCompare(b.data) || a.inicio - b.inicio)
      .map(({ id, data, inicio, minutos, tipo, aulaId, fixada }) => ({
        id,
        date: data,
        start: inicio,
        minutes: minutos,
        kind: tipo,
        lesson_id: aulaId,
        part: partes.get(id)?.part ?? 1,
        parts: partes.get(id)?.parts ?? 1,
        fixed: fixada,
      })),
  };
}

/** As sessões guardadas que ainda estão na agenda, no horário em que estão. */
export const sessoesOndeEstao = (
  { sessions }: PlanoGuardado,
  onde: ReadonlyMap<string, Pick<Mantida, "data" | "inicio" | "minutos">>,
): SessaoDoPlano[] =>
  sessions.flatMap(({ id, kind, lesson_id, fixed }) => {
    const horario = onde.get(id);
    return horario ? [{ id, ...horario, tipo: kind, aulaId: lesson_id, fixada: fixed }] : [];
  });

/** O nome com que a sessão entra na agenda. */
export function tituloDaSessao(
  { tipo, aulaId, parte, partes }: Sessao,
  materia: string,
  aulas: ReadonlyMap<string, string>,
) {
  const base = tipo === "aula" ? (aulas.get(aulaId ?? "") ?? materia) : `Revisão — ${materia}`;
  const sufixo = partes > 1 ? ` (parte ${parte} de ${partes})` : "";
  return `${base.slice(0, 200 - sufixo.length)}${sufixo}`;
}

export const fraseDoQueFalta = (minutos: number) =>
  `${minutos === 1 ? "Falta 1 minuto" : `Faltam ${minutos} minutos`} para tudo caber até a prova.`;
