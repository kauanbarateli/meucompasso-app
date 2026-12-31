export type CoordenadasDoRecorte = { x: number; y: number; width: number; height: number };

/** Frações da imagem orientada, com origem no canto superior esquerdo. */
export function calcularRecorte(
  largura: number,
  altura: number,
  proporcao: number,
  zoom: number,
  horizontal: number,
  vertical: number,
): CoordenadasDoRecorte {
  const larguraDoRecorte = Math.min(largura, altura * proporcao) / zoom;
  const alturaDoRecorte = larguraDoRecorte / proporcao;
  const width = larguraDoRecorte / largura;
  const height = alturaDoRecorte / altura;
  return { x: (1 - width) * horizontal, y: (1 - height) * vertical, width, height };
}
