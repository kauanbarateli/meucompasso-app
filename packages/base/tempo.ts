import cidades from "./cidades-do-brasil.json" with { type: "json" };
import {
  anoNaFaixa,
  chaveCivil,
  lerParede,
  paredeNoFuso,
  resolverParede,
  utcCivil,
} from "./lib/civil.ts";

/** Dia de calendário, "AAAA-MM-DD". Não é um momento: depende do fuso. */
export type DiaCivil = string & { readonly __tipo: "DiaCivil" };
/** Momento exato, em ISO 8601 UTC. */
export type Instante = string & { readonly __tipo: "Instante" };
/** Nome IANA, como "America/Sao_Paulo". */
export type Fuso = string & { readonly __tipo: "Fuso" };

const INSTANTE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** O momento em ISO 8601 UTC. A conversão pode levar uma data das pontas para fora da faixa. */
function emUtc(momento: number): Instante {
  const data = new Date(momento);
  if (!anoNaFaixa(data.getUTCFullYear())) throw new RangeError("Instante inválido.");
  return data.toISOString() as Instante;
}

export function diaCivil(texto: string): DiaCivil {
  const parede = lerParede(texto);
  if (!parede || texto.length !== 10) throw new RangeError("Dia civil inválido.");
  return texto as DiaCivil;
}

export function instante(texto: string): Instante {
  const partes = INSTANTE.exec(texto);
  const momento = Date.parse(texto);
  // `Date.parse` aceita 31/02 e adianta o mês. A parede precisa existir antes.
  if (!partes || !lerParede(partes[1] ?? "") || !Number.isFinite(momento)) {
    throw new RangeError("Instante inválido.");
  }
  return emUtc(momento);
}

export function fuso(nome: string): Fuso {
  // O Intl lança RangeError para nome desconhecido ou vazio.
  new Intl.DateTimeFormat("en-US", { timeZone: nome });
  return nome as Fuso;
}

export function diaCivilDe(momento: Instante, fusoDaConta: Fuso): DiaCivil {
  return chaveCivil(paredeNoFuso(Date.parse(momento), fusoDaConta)) as DiaCivil;
}

/** "AAAA-MM-DDTHH:MM", como a pessoa lê no relógio dela. */
export function paredeDe(momento: Instante, fusoDaConta: Fuso): string {
  const parede = paredeNoFuso(Date.parse(momento), fusoDaConta);
  const hora = String(parede.hora).padStart(2, "0");
  const minuto = String(parede.minuto).padStart(2, "0");
  return `${chaveCivil(parede)}T${hora}:${minuto}`;
}

/**
 * Lê "AAAA-MM-DD" ou "AAAA-MM-DDTHH:MM[:SS]" no fuso pedido. Sem hora, vale o
 * primeiro instante do dia. Hora que o relógio pula avança; hora repetida usa a
 * primeira ocorrência. Devolve nulo para o que não existe no calendário.
 */
export function instanteDaParede(texto: string, fusoDaConta: Fuso): Instante | null {
  const parede = lerParede(texto);
  if (!parede) return null;
  return emUtc(resolverParede(parede, fusoDaConta, texto.length === 10));
}

export function somarDias(dia: DiaCivil, quantidade: number): DiaCivil {
  const [ano = 0, mes = 0, diaDoMes = 0] = dia.split("-").map(Number);
  const data = new Date(utcCivil(ano, mes, diaDoMes + quantidade));
  return chaveCivil({
    ano: data.getUTCFullYear(),
    mes: data.getUTCMonth() + 1,
    dia: data.getUTCDate(),
  }) as DiaCivil;
}

/** `inicio` entra no dia e `fim` já é do dia seguinte. */
export function intervaloDoDia(dia: DiaCivil, fusoDaConta: Fuso) {
  const inicio = instanteDaParede(dia, fusoDaConta) as Instante;
  const fim = instanteDaParede(somarDias(dia, 1), fusoDaConta) as Instante;
  return { inicio, fim };
}

/** As regiões do Brasil, com o nome como se escreve. As outras saem do identificador. */
const CIDADES_DO_BRASIL: Record<string, string> = cidades;

/** "Manaus (GMT−4)": a cidade e a diferença para Greenwich no instante pedido. */
export function nomeDoFuso(regiao: Fuso, momento: Instante): string {
  const cidade =
    CIDADES_DO_BRASIL[regiao] ?? regiao.slice(regiao.lastIndexOf("/") + 1).replaceAll("_", " ");
  const diferenca = new Intl.DateTimeFormat("en-US", {
    timeZone: regiao,
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date(momento))
    .find((parte) => parte.type === "timeZoneName")?.value;
  // O sinal de menos, e não o hífen.
  return `${cidade} (${(diferenca ?? "GMT").replace("-", "−")})`;
}

/**
 * Para uma lista de escolha: as do Brasil primeiro, e em cada parte pelo nome mostrado. Quem
 * mostra outro nome diz qual é, e a ordem o segue.
 */
export function opcoesDeFuso(
  regioes: readonly Fuso[],
  momento: Instante,
  nomear: (regiao: Fuso, momento: Instante) => string = nomeDoFuso,
): { fuso: Fuso; nome: string }[] {
  const fora = (regiao: Fuso) => Number(!Object.hasOwn(CIDADES_DO_BRASIL, regiao));
  const { compare } = new Intl.Collator("pt-BR");
  return regioes
    .map((regiao) => ({ fuso: regiao, nome: nomear(regiao, momento) }))
    .sort((a, b) => fora(a.fuso) - fora(b.fuso) || compare(a.nome, b.nome));
}
