/**
 * Distribui o que falta estudar até a prova nos horários livres. É regra pura: o dia de hoje, a
 * hora, os compromissos e as sessões que ficam chegam por parâmetro, já no fuso da conta.
 * Os horários são minutos desde a meia-noite.
 */
import { type DiaCivil, somarDias } from "@app/base/tempo";

export const SESSAO_MINIMA = 10;
export const REVISAO = 30;
export const FAIXA_PADRAO = { inicio: 8 * 60, fim: 22 * 60 } as const;
const PASSO = 5;

export type TipoDeSessao = "aula" | "revisao_fim" | "revisao_vespera";

export interface Periodo {
  data: DiaCivil;
  inicio: number;
  fim: number;
}

/** O que se estuda: uma aula ou uma das duas revisões. */
export interface Conteudo {
  tipo: TipoDeSessao;
  aulaId: string | null;
}

/** Sessão fixada ou concluída: não muda, ocupa o horário e desconta o que cobre. */
export interface Mantida extends Conteudo {
  data: DiaCivil;
  inicio: number;
  minutos: number;
}

export interface Sessao extends Mantida {
  parte: number;
  partes: number;
}

export interface Sobra extends Conteudo {
  minutos: number;
}

export interface PedidoDePlano {
  /** As aulas não concluídas que a pessoa quer no plano, na ordem da matéria. */
  aulas: readonly { id: string; minutos: number }[];
  prova: DiaCivil;
  hoje: DiaCivil;
  /** A hora de agora: hoje não recebe sessão antes dela. */
  agora: number;
  minutosPorDia: number;
  /** Os dias da semana em que dá para estudar; domingo é 0. */
  dias: readonly number[];
  faixa: { inicio: number; fim: number };
  ocupados: readonly Periodo[];
  mantidas: readonly Mantida[];
  /** O que o plano já usou de hoje em sessões que passaram: pesa no dia, sem contar como feito. */
  usadoHoje?: number;
}

export type Distribuicao =
  | { situacao: "prova_passada" }
  | { situacao: "calculada"; sessoes: Sessao[]; sobras: Sobra[]; faltam: number };

interface Livre {
  inicio: number;
  fim: number;
}
interface Dia {
  data: DiaCivil;
  saldo: number;
  livres: Livre[];
}

const acima = (minuto: number) => Math.ceil(minuto / PASSO) * PASSO;
const chave = ({ tipo, aulaId }: Conteudo) => `${tipo}~${aulaId ?? ""}`;
const tamanho = ({ inicio, fim }: Livre) => fim - inicio;
const maiorLivre = (dia: Dia) => Math.max(0, ...dia.livres.map(tamanho));
/** O que ainda cabe de uma vez no dia. */
const cabe = (dia: Dia) => Math.min(dia.saldo, maiorLivre(dia));

/** Janelas úteis: começam num múltiplo de cinco e têm ao menos uma sessão mínima. */
const uteis = (livres: readonly Livre[]) =>
  livres
    .map(({ inicio, fim }) => ({ inicio: acima(inicio), fim }))
    .filter((livre) => tamanho(livre) >= SESSAO_MINIMA);

function descontar(livres: readonly Livre[], ocupado: Livre) {
  return livres.flatMap(({ inicio, fim }) => {
    if (ocupado.fim <= inicio || ocupado.inicio >= fim) return [{ inicio, fim }];
    return [
      { inicio, fim: Math.min(fim, ocupado.inicio) },
      { inicio: Math.max(inicio, ocupado.fim), fim },
    ].filter((livre) => tamanho(livre) > 0);
  });
}

function diasLivres(pedido: PedidoDePlano) {
  const dias: Dia[] = [];
  for (let data = pedido.hoje; data < pedido.prova; data = somarDias(data, 1)) {
    if (!pedido.dias.includes(new Date(`${data}T00:00:00Z`).getUTCDay())) continue;
    const mantidas = pedido.mantidas.filter((mantida) => mantida.data === data);
    let livres: Livre[] = [
      {
        inicio:
          data === pedido.hoje ? Math.max(pedido.faixa.inicio, pedido.agora) : pedido.faixa.inicio,
        fim: pedido.faixa.fim,
      },
    ];
    for (const ocupado of pedido.ocupados)
      if (ocupado.data === data) livres = descontar(livres, ocupado);
    for (const { inicio, minutos } of mantidas)
      livres = descontar(livres, { inicio, fim: inicio + minutos });
    dias.push({
      data,
      saldo:
        pedido.minutosPorDia -
        mantidas.reduce((soma, { minutos }) => soma + minutos, 0) -
        (data === pedido.hoje ? (pedido.usadoHoje ?? 0) : 0),
      livres: uteis(livres),
    });
  }
  return dias;
}

function restante(pedido: PedidoDePlano, conteudo: Conteudo, total: number) {
  const feito = pedido.mantidas
    .filter((mantida) => chave(mantida) === chave(conteudo))
    .reduce((soma, { minutos }) => soma + minutos, 0);
  return Math.max(0, total - feito);
}

/** A revisão da véspera vai ao fim do último dia que a recebe, e nada do plano passa dela. */
function reservarVespera(pedido: PedidoDePlano, dias: Dia[]) {
  const conteudo: Conteudo = { tipo: "revisao_vespera", aulaId: null };
  const falta = restante(pedido, conteudo, REVISAO);
  if (!falta) return { sessao: null, sobra: 0 };
  const posicao = dias.findLastIndex((dia) => cabe(dia) >= SESSAO_MINIMA);
  const dia = dias[posicao];
  if (!dia) return { sessao: null, sobra: falta };
  const minutos = Math.max(SESSAO_MINIMA, Math.min(falta, cabe(dia)));
  const livre = dia.livres.findLast((item) => tamanho(item) >= minutos);
  if (!livre) return { sessao: null, sobra: falta };
  const inicio = Math.floor((livre.fim - minutos) / PASSO) * PASSO;
  const comeco = Math.max(livre.inicio, inicio);
  dia.saldo -= minutos;
  dia.livres = uteis(descontar(dia.livres, { inicio: comeco, fim: Number.MAX_SAFE_INTEGER }));
  // Os dias depois deste não têm lugar; nada do resto do plano pode ficar depois da véspera.
  dias.length = posicao + 1;
  const sessao: Mantida = { ...conteudo, data: dia.data, inicio: comeco, minutos };
  return { sessao, sobra: Math.max(0, falta - minutos) };
}

/**
 * Aulas na ordem e a revisão do fim da matéria depois da última. `inteiras` deixa para outro dia a
 * aula que cabe nele de uma vez; sem isso, ela se divide para aproveitar o que sobra de hoje.
 */
function distribuirEm(pedido: PedidoDePlano, inteiras: boolean) {
  const dias = diasLivres(pedido);
  const vespera = reservarVespera(pedido, dias);
  const sessoes: Mantida[] = [];
  const sobras: Sobra[] = [];
  const conteudos = [
    ...pedido.aulas.map(({ id, minutos }) => ({
      conteudo: { tipo: "aula" as const, aulaId: id },
      total: minutos,
    })),
    { conteudo: { tipo: "revisao_fim" as const, aulaId: null }, total: REVISAO },
  ];
  // A revisão do fim da matéria vem depois também das aulas que ficaram onde estavam.
  const ultimaFicada = pedido.mantidas
    .filter(({ tipo }) => tipo === "aula")
    .sort(emOrdem)
    .at(-1);
  let posicao = 0;
  for (const { conteudo, total } of conteudos) {
    let falta = restante(pedido, conteudo, total);
    if (falta && conteudo.tipo === "revisao_fim" && ultimaFicada) {
      while ((dias[posicao]?.data ?? ultimaFicada.data) < ultimaFicada.data) posicao++;
      const dia = dias[posicao];
      if (dia?.data === ultimaFicada.data)
        dia.livres = uteis(
          descontar(dia.livres, { inicio: 0, fim: ultimaFicada.inicio + ultimaFicada.minutos }),
        );
    }
    while (falta > 0) {
      const dia = dias[posicao];
      if (!dia) break;
      const inteiro = Math.max(SESSAO_MINIMA, falta);
      let minutos = inteiro;
      if (cabe(dia) < inteiro) {
        const depois = inteiras && dias.slice(posicao + 1).some((outro) => cabe(outro) >= inteiro);
        minutos = Math.min(cabe(dia), falta);
        // O que fica para depois também precisa dar uma sessão.
        if (falta - minutos > 0 && falta - minutos < SESSAO_MINIMA) minutos = falta - SESSAO_MINIMA;
        if (depois || minutos < SESSAO_MINIMA) {
          posicao++;
          continue;
        }
      }
      const livre = dia.livres.find((item) => tamanho(item) >= minutos);
      if (!livre) {
        posicao++;
        continue;
      }
      sessoes.push({ ...conteudo, data: dia.data, inicio: livre.inicio, minutos });
      dia.saldo -= minutos;
      dia.livres = uteis(
        descontar(dia.livres, { inicio: livre.inicio, fim: livre.inicio + minutos }),
      );
      falta = Math.max(0, falta - minutos);
    }
    if (falta > 0) sobras.push({ ...conteudo, minutos: falta });
  }
  if (vespera.sessao) sessoes.push(vespera.sessao);
  if (vespera.sobra) sobras.push({ tipo: "revisao_vespera", aulaId: null, minutos: vespera.sobra });
  return { sessoes, sobras, faltam: sobras.reduce((soma, { minutos }) => soma + minutos, 0) };
}

const emOrdem = (a: Mantida, b: Mantida) => a.data.localeCompare(b.data) || a.inicio - b.inicio;

/** Numera as partes de cada conteúdo, contando as que já ficaram. */
function numerar(pedido: PedidoDePlano, novas: readonly Mantida[]): Sessao[] {
  const todas = [...pedido.mantidas, ...novas].sort(emOrdem);
  return [...novas].sort(emOrdem).map((sessao) => {
    const iguais = todas.filter((outra) => chave(outra) === chave(sessao));
    return { ...sessao, parte: iguais.indexOf(sessao) + 1, partes: iguais.length };
  });
}

/** As sessões novas, sem as que ficam, e o que não coube até a prova. */
export function distribuir(pedido: PedidoDePlano): Distribuicao {
  if (pedido.prova <= pedido.hoje) return { situacao: "prova_passada" };
  let resultado = distribuirEm(pedido, true);
  if (resultado.faltam) {
    const apertado = distribuirEm(pedido, false);
    if (apertado.faltam < resultado.faltam) resultado = apertado;
  }
  return {
    situacao: "calculada",
    sessoes: numerar(pedido, resultado.sessoes),
    sobras: resultado.sobras,
    faltam: resultado.faltam,
  };
}

/** O menor tempo por dia com que tudo cabe, ou nulo quando nem a faixa inteira resolve. */
export function minutosQueResolvem(pedido: PedidoDePlano): number | null {
  const teto = pedido.faixa.fim - pedido.faixa.inicio;
  for (let minutos = acima(pedido.minutosPorDia + 1); minutos <= teto; minutos += PASSO) {
    const tentativa = distribuir({ ...pedido, minutosPorDia: minutos });
    if (tentativa.situacao === "calculada" && !tentativa.faltam) return minutos;
  }
  return null;
}
