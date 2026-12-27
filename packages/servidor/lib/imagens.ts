import { inflateSync } from "node:zlib";
import sharp from "sharp";
import { LIMITES } from "./limites.ts";

export class ImagemInvalida extends Error {}
export class ImagemGrande extends ImagemInvalida {}

const JPEG_SEGMENTOS_MAXIMOS = 512;
const JPEG_VARREDURAS_MAXIMAS = 64;

/** Lê somente a orientação do IFD principal, sem entregar o EXIF à biblioteca nativa. */
function orientacaoExif(bytes: Buffer, inicio: number, fim: number): number | undefined {
  if (fim - inicio < 14 || bytes.toString("binary", inicio, inicio + 6) !== "Exif\0\0") return;
  const tiff = inicio + 6;
  const ordem = bytes.toString("ascii", tiff, tiff + 2);
  if (ordem !== "II" && ordem !== "MM") return;
  const curto = (i: number) => (ordem === "II" ? bytes.readUInt16LE(i) : bytes.readUInt16BE(i));
  const longo = (i: number) => (ordem === "II" ? bytes.readUInt32LE(i) : bytes.readUInt32BE(i));
  if (curto(tiff + 2) !== 42) return;
  const ifd = tiff + longo(tiff + 4);
  if (ifd < tiff + 8 || ifd + 2 > fim) return;
  const quantidade = curto(ifd);
  if (ifd + 2 + quantidade * 12 > fim) return;
  for (let i = 0; i < quantidade; i++) {
    const entrada = ifd + 2 + i * 12;
    if (curto(entrada) === 0x112 && curto(entrada + 2) === 3 && longo(entrada + 4) === 1) {
      const orientacao = curto(entrada + 8);
      if (orientacao >= 1 && orientacao <= 8) return orientacao;
    }
  }
}

/** Descarta metadados não essenciais antes de qualquer biblioteca nativa examiná-los. */
function limparJpeg(bytes: Buffer): {
  bytes: Buffer;
  largura: number;
  altura: number;
  bytesPorAmostra: number;
  integral: boolean;
} {
  const partes: Array<{ inicio: number; fim: number } | Buffer> = [];
  let total = 0;
  const trecho = (inicio: number, fim: number) => {
    if (fim > inicio) {
      partes.push({ inicio, fim });
      total += fim - inicio;
    }
  };
  const inserir = (parte: Buffer) => {
    partes.push(parte);
    total += parte.length;
  };
  trecho(0, 2);
  let posicao = 2;
  let emDados = false;
  let encontrouFim = false;
  let segmentos = 0;
  let varreduras = 0;
  let largura = 0;
  let altura = 0;
  let precisao = 0;
  let quadro = 0;
  let componentes: number[] = [];
  let integral = true;
  let orientacao: number | undefined;
  let jfif = false;
  let adobe = false;
  let totalIcc = 0;
  let quantidadeIcc = 0;
  let partesIcc = 0;
  const iccVistos = new Set<number>();
  while (posicao < bytes.length) {
    if (emDados) {
      const inicio = posicao;
      while (posicao < bytes.length) {
        if (bytes[posicao++] !== 0xff) continue;
        const marcaInicio = posicao - 1;
        while (posicao < bytes.length && bytes[posicao] === 0xff) posicao++;
        const marca = bytes[posicao];
        if (marca === 0 || (marca !== undefined && marca >= 0xd0 && marca <= 0xd7)) {
          posicao++;
          continue;
        }
        posicao = marcaInicio;
        break;
      }
      trecho(inicio, posicao);
      emDados = false;
      if (posicao >= bytes.length) throw new ImagemInvalida();
    }
    const inicio = posicao;
    if (bytes[posicao++] !== 0xff) throw new ImagemInvalida();
    while (posicao < bytes.length && bytes[posicao] === 0xff) posicao++;
    const marca = bytes[posicao++];
    if (marca === 0xd9) {
      trecho(inicio, posicao);
      encontrouFim = true;
      break;
    }
    if (
      marca === undefined ||
      marca === 0 ||
      marca === 0xd8 ||
      marca === 1 ||
      (marca >= 0xd0 && marca <= 0xd7) ||
      posicao + 2 > bytes.length
    )
      throw new ImagemInvalida();
    const tamanho = bytes.readUInt16BE(posicao);
    const fim = posicao + tamanho;
    if (tamanho < 2 || fim > bytes.length) throw new ImagemInvalida();
    const dados = posicao + 2;
    let guardar = false;
    const ehQuadro = marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca);
    if (ehQuadro) {
      if (quadro || tamanho < 8) throw new ImagemInvalida();
      precisao = bytes[posicao + 2] ?? 0;
      altura = bytes.readUInt16BE(posicao + 3);
      largura = bytes.readUInt16BE(posicao + 5);
      const canais = bytes[posicao + 7] ?? 0;
      if (!precisao || precisao > 16 || !canais || canais > 4 || tamanho !== 8 + 3 * canais)
        throw new ImagemInvalida();
      componentes = Array.from({ length: canais }, (_, i) => bytes[posicao + 8 + 3 * i] ?? -1);
      if (new Set(componentes).size !== canais) throw new ImagemInvalida();
      quadro = marca;
      guardar = true;
    } else if (marca === 0xda) {
      const canais = bytes[dados] ?? 0;
      if (
        !quadro ||
        !canais ||
        canais > componentes.length ||
        tamanho !== 6 + 2 * canais ||
        ++varreduras > JPEG_VARREDURAS_MAXIMAS
      )
        throw new ImagemInvalida();
      const usados = Array.from({ length: canais }, (_, i) => bytes[dados + 1 + i * 2] ?? -1);
      if (new Set(usados).size !== canais || usados.some((id) => !componentes.includes(id)))
        throw new ImagemInvalida();
      if (varreduras === 1)
        integral = quadro !== 0xc0 || precisao !== 8 || canais !== componentes.length;
      else integral = true;
      guardar = true;
      emDados = true;
    } else if ([0xc4, 0xcc, 0xdb, 0xdd].includes(marca)) guardar = true;
    else if (
      marca === 0xe0 &&
      !jfif &&
      tamanho >= 16 &&
      bytes.toString("binary", dados, dados + 5) === "JFIF\0"
    ) {
      // Conserva a identificação de cor, mas não a miniatura embutida.
      const cabecalho = Buffer.from(bytes.subarray(inicio, dados + 14));
      cabecalho.writeUInt16BE(16, cabecalho.length - 16);
      cabecalho[cabecalho.length - 2] = 0;
      cabecalho[cabecalho.length - 1] = 0;
      inserir(cabecalho);
      jfif = true;
      segmentos++;
    } else if (marca === 0xe1 && orientacao === undefined && tamanho >= 16) {
      orientacao = orientacaoExif(bytes, dados, fim);
    } else if (
      marca === 0xe2 &&
      tamanho >= 16 &&
      bytes.toString("binary", dados, dados + 12) === "ICC_PROFILE\0"
    ) {
      const numero = bytes[dados + 12] ?? 0;
      const quantidade = bytes[dados + 13] ?? 0;
      if (
        !numero ||
        !quantidade ||
        numero > quantidade ||
        (quantidadeIcc && quantidadeIcc !== quantidade)
      )
        throw new ImagemInvalida();
      quantidadeIcc = quantidade;
      if (!iccVistos.has(numero)) {
        iccVistos.add(numero);
        partesIcc++;
        totalIcc += tamanho - 16;
        if (totalIcc > LIMITES.arquivos.imagemMetadadosBytes) throw new ImagemGrande();
        guardar = true;
      }
    } else if (
      marca === 0xee &&
      !adobe &&
      tamanho >= 14 &&
      bytes.toString("ascii", dados, dados + 5) === "Adobe"
    ) {
      // O transformador Adobe define a interpretação dos canais CMYK.
      const cabecalho = Buffer.from(bytes.subarray(inicio, dados + 12));
      cabecalho.writeUInt16BE(14, cabecalho.length - 14);
      inserir(cabecalho);
      adobe = true;
      segmentos++;
    } else if (marca === 0xdc) throw new ImagemInvalida();
    else if (!(marca >= 0xe0 && marca <= 0xef) && marca !== 0xfe) throw new ImagemInvalida();
    if (guardar) {
      trecho(inicio, fim);
      segmentos++;
    }
    if (segmentos > JPEG_SEGMENTOS_MAXIMOS) throw new ImagemInvalida();
    posicao = fim;
  }
  if (!encontrouFim || !quadro || !varreduras || (quantidadeIcc && partesIcc !== quantidadeIcc))
    throw new ImagemInvalida();
  if (orientacao !== undefined) {
    if (++segmentos > JPEG_SEGMENTOS_MAXIMOS) throw new ImagemInvalida();
    const exif = Buffer.from([
      0xff,
      0xe1,
      0,
      34,
      69,
      120,
      105,
      102,
      0,
      0,
      77,
      77,
      0,
      42,
      0,
      0,
      0,
      8,
      0,
      1,
      1,
      18,
      0,
      3,
      0,
      0,
      0,
      1,
      0,
      orientacao,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
    // EXIF pode aparecer entre varreduras; para orientar, o cabeçalho deve anteceder o quadro.
    partes.splice(1, 0, exif);
    total += exif.length;
  }
  const limpo = Buffer.allocUnsafe(total);
  let destino = 0;
  for (const parte of partes) {
    if (Buffer.isBuffer(parte)) {
      parte.copy(limpo, destino);
      destino += parte.length;
    } else {
      bytes.copy(limpo, destino, parte.inicio, parte.fim);
      destino += parte.fim - parte.inicio;
    }
  }
  return { bytes: limpo, largura, altura, bytesPorAmostra: precisao > 8 ? 2 : 1, integral };
}

/** Os textos e perfis PNG podem se expandir mesmo quando a imagem tem só um pixel. */
function conferirMetadadosPng(bytes: Buffer): void {
  let posicao = 8;
  let total = 0;
  let perfis = 0;
  const limite = LIMITES.arquivos.imagemMetadadosBytes;
  function acrescentar(quantidade: number) {
    total += quantidade;
    if (total > limite) throw new ImagemGrande();
  }
  function descomprimidos(dados: Buffer) {
    const restante = limite - total;
    if (restante < 1) throw new ImagemGrande();
    try {
      acrescentar(inflateSync(dados, { maxOutputLength: restante }).byteLength);
    } catch (erro) {
      if (
        erro instanceof ImagemGrande ||
        (erro instanceof Error && "code" in erro && erro.code === "ERR_BUFFER_TOO_LARGE")
      )
        throw new ImagemGrande();
      throw new ImagemInvalida();
    }
  }
  while (posicao + 12 <= bytes.length) {
    const tamanho = bytes.readUInt32BE(posicao);
    const fim = posicao + 12 + tamanho;
    if (fim > bytes.length) throw new ImagemInvalida();
    const tipo = bytes.toString("ascii", posicao + 4, posicao + 8);
    const dados = bytes.subarray(posicao + 8, posicao + 8 + tamanho);
    if ((bytes[posicao + 4] ?? 0) & 0x20) {
      acrescentar(12);
      if (tipo === "zTXt" || tipo === "iCCP") {
        if (tipo === "iCCP" && ++perfis > 1) throw new ImagemInvalida();
        const fimNome = dados.indexOf(0);
        if (fimNome < 1 || dados[fimNome + 1] !== 0) throw new ImagemInvalida();
        acrescentar(fimNome + 2);
        descomprimidos(dados.subarray(fimNome + 2));
      } else if (tipo === "iTXt") {
        const fimNome = dados.indexOf(0);
        if (fimNome < 1 || fimNome + 3 >= dados.length) throw new ImagemInvalida();
        const comprimido = dados[fimNome + 1];
        if ((comprimido !== 0 && comprimido !== 1) || dados[fimNome + 2] !== 0)
          throw new ImagemInvalida();
        const fimIdioma = dados.indexOf(0, fimNome + 3);
        const fimTraducao = fimIdioma < 0 ? -1 : dados.indexOf(0, fimIdioma + 1);
        if (fimTraducao < 0) throw new ImagemInvalida();
        acrescentar(fimTraducao + 1);
        const texto = dados.subarray(fimTraducao + 1);
        if (comprimido) descomprimidos(texto);
        else acrescentar(texto.length);
      } else acrescentar(dados.length);
    }
    posicao = fim;
    if (tipo === "IEND") break;
  }
}

/** Confere dimensões e formato antes de entregar bytes ao decodificador nativo. */
function cabecalho(bytes: Buffer): { tipo: "image/jpeg" | "image/png"; limpos: Buffer } {
  let largura = 0;
  let altura = 0;
  let tipo: "image/jpeg" | "image/png";
  let limpos = bytes;
  let bytesPorAmostra = 1;
  let integral = false;
  if (
    bytes.length >= 33 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    if (
      bytes.readUInt32BE(8) !== 13 ||
      bytes.toString("ascii", 12, 16) !== "IHDR" ||
      !bytes.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]))
    )
      throw new ImagemInvalida();
    largura = bytes.readUInt32BE(16);
    altura = bytes.readUInt32BE(20);
    const bits = bytes[24];
    const cor = bytes[25];
    const entrelacamento = bytes[28];
    if (
      !bits ||
      ![1, 2, 4, 8, 16].includes(bits) ||
      cor === undefined ||
      ![0, 2, 3, 4, 6].includes(cor) ||
      (entrelacamento !== 0 && entrelacamento !== 1)
    )
      throw new ImagemInvalida();
    bytesPorAmostra = bits === 16 ? 2 : 1;
    integral = entrelacamento === 1 || bits === 16;
    tipo = "image/png";
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const jpeg = limparJpeg(bytes);
    largura = jpeg.largura;
    altura = jpeg.altura;
    bytesPorAmostra = jpeg.bytesPorAmostra;
    integral = jpeg.integral;
    limpos = jpeg.bytes;
    tipo = "image/jpeg";
  } else throw new ImagemInvalida();
  if (!largura || !altura) throw new ImagemInvalida();
  if (
    largura > LIMITES.arquivos.imagemLadoEntrada ||
    altura > LIMITES.arquivos.imagemLadoEntrada ||
    largura * altura > LIMITES.arquivos.imagemPixels
  )
    throw new ImagemGrande();
  // O decodificador pode expandir tons de cinza ou paleta até quatro canais.
  const aberto = largura * altura * 4 * bytesPorAmostra;
  const tetoAberto = integral
    ? LIMITES.arquivos.imagemAbertaIntegralBytes
    : LIMITES.arquivos.imagemAbertaBytes;
  if (!Number.isSafeInteger(aberto) || aberto > tetoAberto) throw new ImagemGrande();
  if (tipo === "image/png") conferirMetadadosPng(bytes);
  return { tipo, limpos };
}

let ocupada = false;
export function tentarReservarImagem(): (() => void) | null {
  if (ocupada) return null;
  ocupada = true;
  return () => {
    ocupada = false;
  };
}
// Estes limites são do processo, não apenas de uma instância do transformador.
sharp.concurrency(1);
sharp.cache(false);

export async function reprocessarImagem(
  bytes: Buffer,
  tipos: readonly string[],
  ladoMaximo?: number,
  larguraMinima?: number,
) {
  if (bytes.length > LIMITES.arquivos.imagemBytes) throw new ImagemInvalida();
  const { tipo, limpos } = cabecalho(bytes);
  if (!tipos.includes(tipo)) throw new ImagemInvalida();
  if (ladoMaximo !== undefined && (!Number.isSafeInteger(ladoMaximo) || ladoMaximo < 1))
    throw new ImagemInvalida();
  const lado = Math.min(ladoMaximo ?? LIMITES.arquivos.imagemLado, LIMITES.arquivos.imagemLado);
  if (larguraMinima !== undefined && (!Number.isSafeInteger(larguraMinima) || larguraMinima < 1))
    throw new ImagemInvalida();
  try {
    if (larguraMinima !== undefined) {
      const meta = await sharp(limpos, {
        limitInputPixels: LIMITES.arquivos.imagemPixels,
        sequentialRead: true,
        failOn: "warning",
      }).metadata();
      const orientacaoTrocada =
        meta.orientation !== undefined && meta.orientation >= 5 && meta.orientation <= 8;
      const largura = orientacaoTrocada ? meta.height : meta.width;
      if (largura === undefined || largura < larguraMinima) throw new ImagemInvalida();
    }
    // A fila de avisos do libvips é do processo, e quem termina uma operação a esvazia. Uma
    // imagem de um ponto leva o que outro uso tiver deixado, antes de ele recusar esta foto.
    await sharp({ create: { width: 1, height: 1, channels: 3, background: "#000000" } })
      .png()
      .toBuffer();
    const imagem = sharp(limpos, {
      limitInputPixels: LIMITES.arquivos.imagemPixels,
      sequentialRead: true,
      failOn: "warning",
    })
      .rotate()
      .resize({ width: lado, height: lado, fit: "inside", withoutEnlargement: true });
    let recebeuAviso = false;
    imagem.on("warning", () => {
      recebeuAviso = true;
    });
    const resultado = await (tipo === "image/jpeg" ? imagem.jpeg() : imagem.png()).toBuffer();
    if (recebeuAviso) throw new ImagemInvalida();
    return { tipo, bytes: resultado };
  } catch {
    throw new ImagemInvalida();
  }
}
