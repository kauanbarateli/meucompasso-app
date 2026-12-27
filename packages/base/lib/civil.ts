// Origem: Segundo Cérebro, revisão 61a4f73d, src/core/tempo/civil.ts e tempo.ts.
// Registro em docs/origem.md.

export interface Parede {
  ano: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

const PAREDE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/** Os anos que a base aceita: os de quatro dígitos sem o ano zero, que o banco não tem. */
export const anoNaFaixa = (ano: number) => ano >= 1 && ano <= 9999;

/** Construção UTC sem a conversão implícita de anos 0..99 para 1900..1999. */
export function utcCivil(
  ano: number,
  mes: number,
  dia: number,
  hora = 0,
  minuto = 0,
  segundo = 0,
): number {
  const data = new Date(0);
  data.setUTCFullYear(ano, mes - 1, dia);
  data.setUTCHours(hora, minuto, segundo, 0);
  return data.getTime();
}

/** Nulo quando o texto não tem o formato ou o dia não existe no calendário. */
export function lerParede(texto: string): Parede | null {
  const partes = PAREDE.exec(texto);
  if (!partes) return null;
  const [ano = 0, mes = 0, dia = 0, hora = 0, minuto = 0, segundo = 0] = partes
    .slice(1)
    .map((parte) => Number(parte ?? 0));
  if (!anoNaFaixa(ano) || mes < 1 || mes > 12 || hora > 23 || minuto > 59 || segundo > 59) {
    return null;
  }
  const ultimoDia = new Date(utcCivil(ano, mes + 1, 0)).getUTCDate();
  if (dia < 1 || dia > ultimoDia) return null;
  return { ano, mes, dia, hora, minuto, segundo };
}

/**
 * O ano da parede sai do instante, e não do texto do Intl: o nome da era antes de Cristo muda
 * com a versão do ICU, e o Node oficial de Linux nem o manda no calendário iso8601. A parede
 * fica a menos de um mês do instante em UTC, então o ano só difere na virada.
 */
function anoDaParede(momento: number, mes: number): number {
  const utc = new Date(momento);
  const mesEmUtc = utc.getUTCMonth() + 1;
  const virada = mes === 1 && mesEmUtc === 12 ? 1 : mes === 12 && mesEmUtc === 1 ? -1 : 0;
  return utc.getUTCFullYear() + virada;
}

const formatos = new Map<string, Intl.DateTimeFormat>();

export function paredeNoFuso(momento: number, fuso: string): Parede {
  let formato = formatos.get(fuso);
  if (!formato) {
    formato = new Intl.DateTimeFormat("en-US", {
      timeZone: fuso,
      calendar: "iso8601",
      numberingSystem: "latn",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatos.set(fuso, formato);
  }
  const partes = formato.formatToParts(new Date(momento));
  const campo = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value ?? "";
  const mes = Number(campo("month"));
  return {
    ano: anoDaParede(momento, mes),
    mes,
    dia: Number(campo("day")),
    hora: Number(campo("hour")) % 24,
    minuto: Number(campo("minute")),
    segundo: Number(campo("second")),
  };
}

function paredeComoUtc(momento: number, fuso: string): number {
  const p = paredeNoFuso(momento, fuso);
  return utcCivil(p.ano, p.mes, p.dia, p.hora, p.minuto, p.segundo);
}

function deslocamento(momento: number, fuso: string): number {
  // O Intl expõe segundos; os dois lados precisam da mesma precisão.
  return paredeComoUtc(momento, fuso) - Math.floor(momento / 1_000) * 1_000;
}

/**
 * Primeira ocorrência quando o relógio repete; avanço pela duração do salto
 * quando a hora não existe. A janela cobre saltos IANA de um dia inteiro, sem
 * depender do fuso do processo. Com `inicioDoDia`, devolve o primeiro instante
 * válido a partir da meia-noite, mesmo quando a transição pula a meia-noite.
 */
export function resolverParede(p: Parede, fuso: string, inicioDoDia: boolean): number {
  const parede = utcCivil(p.ano, p.mes, p.dia, p.hora, p.minuto, p.segundo);
  const deslocamentos = new Set<number>();
  for (let horas = -48; horas <= 48; horas += 12) {
    deslocamentos.add(deslocamento(parede + horas * 3_600_000, fuso));
  }
  const candidatos = [...deslocamentos].map((valor) => {
    const momento = parede - valor;
    return { momento, local: paredeComoUtc(momento, fuso) };
  });
  const exatos = candidatos.filter((candidato) => candidato.local === parede);
  if (exatos.length) return Math.min(...exatos.map((candidato) => candidato.momento));

  const [depois] = candidatos
    .filter((candidato) => candidato.local > parede)
    .sort((a, b) => a.local - b.local || a.momento - b.momento);
  const [antes] = candidatos
    .filter((candidato) => candidato.local < parede)
    .sort((a, b) => b.local - a.local || b.momento - a.momento);
  if (!depois || !antes) throw new RangeError("Não há este horário civil neste fuso.");
  if (!inicioDoDia) return depois.momento;

  // No intervalo do salto, localizar a borda exata evita lacuna entre os dias.
  let esquerda = antes.momento;
  let direita = depois.momento;
  while (direita - esquerda > 1) {
    const meio = esquerda + Math.floor((direita - esquerda) / 2);
    if (paredeComoUtc(meio, fuso) < parede) esquerda = meio;
    else direita = meio;
  }
  return direita;
}

/** Lança fora dos anos aceitos: um resultado de conta não vira texto que ninguém lê de volta. */
export function chaveCivil(p: Pick<Parede, "ano" | "mes" | "dia">): string {
  if (!anoNaFaixa(p.ano)) throw new RangeError("Fora dos anos de 0001 a 9999.");
  const ano = String(p.ano).padStart(4, "0");
  return `${ano}-${String(p.mes).padStart(2, "0")}-${String(p.dia).padStart(2, "0")}`;
}
