/**
 * As regras da busca: como o texto se compara, o que casa, o trecho e o destaque. Valem iguais no
 * serviço e no Mac sem internet, que procura só na cópia local.
 */

export * from "./lib/atalhos.ts";

export const TAMANHO_DO_TERMO = 100;
export const POR_GRUPO = 5;
/** Quantos "Ver mais" traz de um grupo. */
export const POR_GRUPO_AMPLIADO = 50;
export const RECENTES = 10;
const TAMANHO_DO_TRECHO = 120;
const ANTES_DO_ACHADO = 30;

/** Um pedaço do texto como foi escrito, com ou sem destaque. */
export interface Parte {
  texto: string;
  destaque: boolean;
}

const simplificar = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

interface Palavra {
  /** Sem acento nem maiúscula. */
  forma: string;
  inicio: number;
  fim: number;
  /** Por letra da forma, onde ela termina no texto original. */
  fins: number[];
}

/** Acentos soltos ficam com a letra anterior: o texto pode chegar decomposto. */
const LETRA = /[\p{L}\p{N}]\p{M}*/gu;

function separar(original: string): Palavra[] {
  const palavras: Palavra[] = [];
  let atual: Palavra | undefined;
  for (const achado of original.matchAll(LETRA)) {
    const inicio = achado.index;
    const fim = inicio + achado[0].length;
    const forma = simplificar(achado[0]);
    if (!forma) continue;
    if (!atual || atual.fim !== inicio) {
      atual = { forma: "", inicio, fim: inicio, fins: [] };
      palavras.push(atual);
    }
    atual.forma += forma;
    atual.fim = fim;
    for (let letra = 0; letra < forma.length; letra++) atual.fins.push(fim);
  }
  return palavras;
}

/** As palavras distintas de um texto, na forma em que se comparam. É o que o índice guarda. */
export function palavrasDe(texto: string): string[] {
  return [...new Set(separar(texto).map(({ forma }) => forma))];
}

/** Cada palavra digitada vale como começo de palavra. Pontuação não conta. */
export const palavrasDoTermo = (termo: string) => palavrasDe(termo.slice(0, TAMANHO_DO_TERMO));

export function casa(termos: readonly string[], ...textos: string[]): boolean {
  if (!termos.length) return false;
  const palavras = textos.flatMap(palavrasDe);
  return termos.every((termo) => palavras.some((palavra) => palavra.startsWith(termo)));
}

function marcas(texto: string, termos: readonly string[]) {
  return separar(texto).flatMap((palavra) => {
    const maior = Math.max(
      0,
      ...termos.filter((termo) => palavra.forma.startsWith(termo)).map((termo) => termo.length),
    );
    return maior ? [{ inicio: palavra.inicio, fim: palavra.fins[maior - 1] as number }] : [];
  });
}

/** O texto em partes, destacando o começo de cada palavra que casou. */
export function destacar(texto: string, termos: readonly string[]): Parte[] {
  const partes: Parte[] = [];
  let ate = 0;
  for (const { inicio, fim } of marcas(texto, termos)) {
    if (inicio > ate) partes.push({ texto: texto.slice(ate, inicio), destaque: false });
    partes.push({ texto: texto.slice(inicio, fim), destaque: true });
    ate = fim;
  }
  if (ate < texto.length) partes.push({ texto: texto.slice(ate), destaque: false });
  return partes;
}

/** Uma janela do texto em volta do primeiro achado; sem achado nele, o começo. */
export function trecho(texto: string, termos: readonly string[]): Parte[] {
  const corrido = texto.replace(/\s+/g, " ").trim();
  if (!corrido) return [];
  const primeiro = marcas(corrido, termos)[0]?.inicio ?? 0;
  let inicio = Math.max(0, primeiro - ANTES_DO_ACHADO);
  if (inicio > 0) {
    const espaco = corrido.indexOf(" ", inicio);
    if (espaco !== -1 && espaco < primeiro) inicio = espaco + 1;
  }
  let fim = Math.min(corrido.length, inicio + TAMANHO_DO_TRECHO);
  if (fim < corrido.length) {
    const espaco = corrido.lastIndexOf(" ", fim);
    if (espaco > primeiro) fim = espaco;
  }
  const janela = `${inicio > 0 ? "…" : ""}${corrido.slice(inicio, fim)}${fim < corrido.length ? "…" : ""}`;
  return destacar(janela, termos);
}

/** O que se procura, já lido de onde estiver: do serviço ou da cópia do Mac. */
export interface Encontravel {
  id: string;
  titulo: string;
  texto: string;
  origem: string | null;
  mudadoEm: string;
  campos?: readonly ({ tipo: "texto"; valor: string } | { tipo: "dinheiro"; valor: number })[];
}

/** A classificação acompanha o campo: dinheiro não vira texto de busca. */
export function textoPesquisavel(item: Encontravel): string {
  return [
    item.texto,
    ...(item.campos ?? []).flatMap((campo) => (campo.tipo === "texto" ? [campo.valor] : [])),
  ].join(" ");
}

export interface Resultado {
  id: string;
  titulo: Parte[];
  trecho: Parte[];
  origem: string | null;
}

/** Quem tem o termo no título vem antes; depois, o mudado há menos tempo. */
export function ordenar<Item extends Encontravel>(
  itens: readonly Item[],
  termos: readonly string[],
): Item[] {
  return itens
    .filter((item) => casa(termos, item.titulo, textoPesquisavel(item)))
    .map((item) => ({ item, noTitulo: casa(termos, item.titulo) }))
    .sort(
      (a, b) =>
        Number(b.noTitulo) - Number(a.noTitulo) ||
        b.item.mudadoEm.localeCompare(a.item.mudadoEm) ||
        b.item.id.localeCompare(a.item.id),
    )
    .map(({ item }) => item);
}

export function resultado(item: Encontravel, termos: readonly string[]): Resultado {
  return {
    id: item.id,
    titulo: destacar(item.titulo, termos),
    trecho: trecho(textoPesquisavel(item), termos),
    origem: item.origem,
  };
}

/** "Nada encontrado", "1 resultado", "7 resultados ou mais". */
export function quantidadeDeResultados(total: number, haMais: boolean): string {
  if (total === 0) return "Nada encontrado";
  return `${total} ${total === 1 ? "resultado" : "resultados"}${haMais ? " ou mais" : ""}`;
}
