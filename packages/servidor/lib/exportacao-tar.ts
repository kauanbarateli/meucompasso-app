import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";

const BLOCO = 512;
export const FIM_DO_TAR = Buffer.alloc(BLOCO * 2);

function escreverOctal(cabecalho: Buffer, numero: number, posicao: number, largura: number) {
  const octal = numero.toString(8).padStart(largura - 1, "0");
  if (octal.length >= largura) throw new Error("Campo fora da faixa de USTAR.");
  cabecalho.write(octal, posicao, largura - 1, "ascii");
}

export function tamanhoDaEntrada(tamanho: number) {
  return BLOCO + Math.ceil(tamanho / BLOCO) * BLOCO;
}

export function entradaDeTar(nome: string, tamanho: number) {
  const segmentos = nome.split("/");
  if (
    nome.length > 100 ||
    segmentos.some((segmento) => !/^[a-z0-9_-][a-z0-9._-]*$/i.test(segmento)) ||
    !Number.isSafeInteger(tamanho) ||
    tamanho < 0
  ) {
    throw new Error("Entrada inválida no arquivo de exportação.");
  }
  const cabecalho = Buffer.alloc(BLOCO);
  cabecalho.write(nome, 0, 100, "ascii");
  escreverOctal(cabecalho, 0o600, 100, 8);
  escreverOctal(cabecalho, 0, 108, 8);
  escreverOctal(cabecalho, 0, 116, 8);
  escreverOctal(cabecalho, tamanho, 124, 12);
  escreverOctal(cabecalho, 0, 136, 12);
  cabecalho.fill(32, 148, 156);
  cabecalho.write("0", 156, 1, "ascii");
  cabecalho.write("ustar\0" + "00", 257, 8, "ascii");
  const soma = cabecalho.reduce((total, byte) => total + byte, 0);
  escreverOctal(cabecalho, soma, 148, 7);
  return {
    cabecalho,
    enchimento: Buffer.alloc((BLOCO - (tamanho % BLOCO)) % BLOCO),
  };
}

export async function escreverEntrada(
  arquivo: FileHandle,
  nome: string,
  tamanho: number,
  bytes: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
) {
  const { cabecalho, enchimento } = entradaDeTar(nome, tamanho);
  await arquivo.writeFile(cabecalho);
  let escritos = 0;
  for await (const bloco of bytes) {
    escritos += bloco.byteLength;
    if (escritos > tamanho) throw new Error("O arquivo exportado excedeu o tamanho previsto.");
    await arquivo.writeFile(bloco);
  }
  if (escritos !== tamanho) throw new Error("O arquivo exportado chegou incompleto.");
  await arquivo.writeFile(enchimento);
}

const entidades: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapar = (valor: string) =>
  valor.replace(/[&<>"']/g, (simbolo) => entidades[simbolo] ?? "");

const ESTILO_DA_COPIA = `
:root{color-scheme:light dark;background:#fbfaf8;color:#182b42;font:1rem/1.5 system-ui,sans-serif}
main{width:min(50rem,calc(100% - 2rem));margin:2rem auto;overflow-wrap:anywhere}
article{border-block-start:1px solid #c8ccd1;margin-block:1rem;padding-block:.5rem}
dt{font-weight:600}dd{margin:0 0 .5rem}a{color:#233f82}a:focus-visible{outline:2px solid}
@media(prefers-color-scheme:dark){:root{background:#151618;color:#f3f3f3}article{border-color:#747a84}a{color:#bcceeb}}
`;
const hashDoEstilo = createHash("sha256").update(ESTILO_DA_COPIA).digest("base64");
export const INICIO_DO_HTML = `<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'sha256-${hashDoEstilo}'"><style>${ESTILO_DA_COPIA}</style><title>Meus dados</title><main><h1>Meus dados</h1>`;

export function linhaLegivel(modulo: string, tipo: string, linha: object) {
  const campos = Object.entries(linha).map(([campo, valor]) => {
    const texto = typeof valor === "string" ? valor : (JSON.stringify(valor) ?? "");
    return `<dt>${escapar(campo)}</dt><dd><pre>${escapar(texto)}</pre></dd>`;
  });
  return `<section><h2>${escapar(modulo)} · ${escapar(tipo)}</h2><dl>${campos.join("")}</dl></section>`;
}
