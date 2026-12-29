/**
 * Gera os PNG a partir de `icone.svg`, com o `sips` do macOS. Rode depois de mudar o desenho:
 * `node apps/mac/scripts/desenhar-icone.ts`. Cada PNG guarda o resumo do SVG de que saiu, e o
 * teste acusa quando os dois se separam.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";

const aqui = (caminho: string) => fileURLToPath(new URL(caminho, import.meta.url));
const desenho = readFileSync(aqui("../../web/public/icone.svg"), "utf8");
const resumo = createHash("sha256").update(desenho).digest("hex");
const pasta = mkdtempSync(join(tmpdir(), "icone-"));

function trocar(svg: string, antigo: string | RegExp, novo: string): string {
  const trocado = svg.replaceAll(antigo, novo);
  if (trocado === svg) throw new Error(`O desenho não tem mais ${antigo}.`);
  return trocado;
}

/** Um bloco de texto do PNG, logo antes do fim do arquivo. */
function marcar(png: Buffer): Buffer {
  const corpo = Buffer.from(`tEXtorigem\0${resumo}`, "latin1");
  const bloco = Buffer.alloc(corpo.length + 8);
  bloco.writeUInt32BE(corpo.length - 4, 0);
  corpo.copy(bloco, 4);
  bloco.writeUInt32BE(crc32(corpo), corpo.length + 4);
  return Buffer.concat([png.subarray(0, -12), bloco, png.subarray(-12)]);
}

function gerar(svg: string, lado: number, destino: string): void {
  const origem = join(pasta, "desenho.svg");
  const saida = join(pasta, "desenho.png");
  writeFileSync(origem, svg);
  execFileSync("sips", ["-s", "format", "png", "-z", `${lado}`, `${lado}`, origem, "--out", saida]);
  writeFileSync(aqui(destino), marcar(readFileSync(saida)));
}

try {
  gerar(desenho, 1024, "../../web/public/icone.png");
  // O app de ensaio e o de teste: o mesmo símbolo em placa clara, para não se confundirem.
  let claro = trocar(desenho, "#FFFFFF", "#17191D");
  claro = trocar(claro, 'stop-color="#262A31"', 'stop-color="#FFFFFF"');
  claro = trocar(claro, 'offset="1" stop-color="#17191D"', 'offset="1" stop-color="#E7E9EC"');
  gerar(claro, 1024, "../icone-de-teste.png");
  // O atalho do celular recorta o canto sozinho: o fundo vai até a borda.
  const cheio = trocar(
    desenho,
    /<path id="placa" d="[^"]+"/g,
    '<path id="placa" d="M0 0H1024V1024H0Z"',
  );
  gerar(cheio, 180, "../../web/public/icone-atalho.png");
} finally {
  rmSync(pasta, { recursive: true, force: true });
}
