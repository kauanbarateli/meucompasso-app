import { type Fuso, type Instante, paredeDe } from "@app/base/tempo";

/** Usa exclusivamente o instante corrigido e o fuso fornecidos pela casca. */
export function montarCabecalho({
  agora,
  fuso,
  nome,
}: {
  agora: Instante;
  fuso: Fuso;
  nome: string;
}) {
  const hora = Number(paredeDe(agora, fuso).slice(11, 13));
  const periodo =
    hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
  const primeiroNome = nome.trim().split(/\s+/)[0];
  const saudacao = `${periodo}${primeiroNome ? `, ${primeiroNome}` : ""}.`;
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(agora));
  return { saudacao, data };
}

/** Um registro pode ser declarado por mais de uma origem. */
export interface ItemDoDia {
  id: string;
  registro: string;
  titulo: string;
  dia: import("@app/base/tempo").DiaCivil;
  hora: string | null;
}

/** Ordena no dia civil da conta, sem consultar o relógio nem alterar a entrada. */
export function selecionarPrioridadesDoDia<T extends ItemDoDia>(
  itens: readonly T[],
  agora: Instante,
  fuso: Fuso,
  limite = 3,
): T[] {
  const hoje = paredeDe(agora, fuso).slice(0, 10);
  const grupo = (item: T) => (item.dia < hoje ? 0 : item.dia === hoje ? (item.hora ? 1 : 2) : 3);
  const ordenados = [...itens].sort(
    (a, b) =>
      grupo(a) - grupo(b) ||
      a.dia.localeCompare(b.dia) ||
      (a.hora ?? "99:99").localeCompare(b.hora ?? "99:99") ||
      a.titulo.localeCompare(b.titulo, "pt-BR") ||
      a.id.localeCompare(b.id),
  );
  const vistos = new Set<string>();
  return ordenados
    .filter((item) => {
      if (vistos.has(item.registro)) return false;
      vistos.add(item.registro);
      return true;
    })
    .slice(0, limite);
}

/** O perfil pode sobrescrever a conta; ausência em ambos mantém a paisagem original. */
export function escolherCapa<T>(perfil: T | null, conta: T | null) {
  if (perfil !== null) return { origem: "perfil" as const, imagem: perfil };
  if (conta !== null) return { origem: "conta" as const, imagem: conta };
  return { origem: "paisagem" as const, imagem: null };
}

/** Coordenadas do recorte na imagem, com o ponto de foco normalizado entre zero e um. */
export function enquadrarCapa(
  largura: number,
  altura: number,
  larguraDaFaixa: number,
  alturaDaFaixa: number,
  foco: { x: number; y: number },
) {
  if (
    ![largura, altura, larguraDaFaixa, alturaDaFaixa, foco.x, foco.y].every(Number.isFinite) ||
    largura <= 0 ||
    altura <= 0 ||
    larguraDaFaixa <= 0 ||
    alturaDaFaixa <= 0
  )
    throw new RangeError("Dimensões ou foco inválidos.");
  const escala = Math.max(larguraDaFaixa / largura, alturaDaFaixa / altura);
  const larguraDoRecorte = larguraDaFaixa / escala;
  const alturaDoRecorte = alturaDaFaixa / escala;
  const limitar = (n: number, maximo: number) => Math.max(0, Math.min(maximo, n));
  return {
    x: limitar(foco.x * largura - larguraDoRecorte / 2, largura - larguraDoRecorte),
    y: limitar(foco.y * altura - alturaDoRecorte / 2, altura - alturaDoRecorte),
    largura: larguraDoRecorte,
    altura: alturaDoRecorte,
  };
}

export type CorDaCapa = readonly [number, number, number];
export type TemaDaCapa = "claro" | "grafite";

/** Composição do véu em sRGB, seguida da luminância relativa usada pelo contraste. */
export function contrasteSobreVeu(pixel: CorDaCapa, tema: TemaDaCapa, opacidade: number) {
  const branco = tema === "claro";
  const alpha = Math.max(0, Math.min(1, opacidade));
  const linear = pixel.map((canal) => {
    const valor =
      (Math.max(0, Math.min(255, canal)) * (1 - alpha) + (branco ? 255 : 0) * alpha) / 255;
    return valor <= 0.04045 ? valor / 12.92 : ((valor + 0.055) / 1.055) ** 2.4;
  });
  const luminancia =
    0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
  return branco ? (luminancia + 0.05) / 0.05 : 1.05 / (luminancia + 0.05);
}

/** Determina o véu mínimo para a pior amostra fornecida da área ocupada pelo texto. */
export function calcularVeu(amostras: readonly CorDaCapa[], tema: TemaDaCapa) {
  if (amostras.length === 0) throw new RangeError("A área do texto precisa de amostras.");
  if (
    amostras.some((pixel) =>
      pixel.some((canal) => !Number.isFinite(canal) || canal < 0 || canal > 255),
    )
  )
    throw new RangeError("Cor inválida.");
  const suficiente = (alpha: number) =>
    amostras.every((pixel) => contrasteSobreVeu(pixel, tema, alpha) >= 4.5);
  if (suficiente(0)) return 0;
  let baixo = 0;
  let alto = 1;
  for (let passo = 0; passo < 40; passo++) {
    const meio = (baixo + alto) / 2;
    if (suficiente(meio)) alto = meio;
    else baixo = meio;
  }
  return alto;
}
