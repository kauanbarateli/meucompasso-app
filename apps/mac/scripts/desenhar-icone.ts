/**
 * Gera os PNG a partir dos três originais em SVG, com o `sips` do macOS. Rode depois de mudar o desenho:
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
const pasta = mkdtempSync(join(tmpdir(), "icone-"));

/** Um bloco de texto do PNG, logo antes do fim do arquivo. */
function marcar(png: Buffer, resumo: string): Buffer {
  const corpo = Buffer.from(`tEXtorigem\0${resumo}`, "latin1");
  const bloco = Buffer.alloc(corpo.length + 8);
  bloco.writeUInt32BE(corpo.length - 4, 0);
  corpo.copy(bloco, 4);
  bloco.writeUInt32BE(crc32(corpo), corpo.length + 4);
  return Buffer.concat([png.subarray(0, -12), bloco, png.subarray(-12)]);
}

function gerar(arquivo: string, lado: number, destino: string): void {
  const svg = readFileSync(aqui(arquivo), "utf8");
  const resumo = createHash("sha256").update(svg).digest("hex");
  const origem = join(pasta, "desenho.svg");
  const saida = join(pasta, "desenho.png");
  // Rasteriza no tamanho final, sem ampliar uma imagem de 64 px.
  writeFileSync(
    origem,
    svg.replace(/<svg[^>]+>/, (tag) => tag.replace(/(width|height)="[^"]*"/g, `$1="${lado}"`)),
  );
  execFileSync("sips", ["-s", "format", "png", "-z", `${lado}`, `${lado}`, origem, "--out", saida]);
  writeFileSync(aqui(destino), marcar(readFileSync(saida), resumo));
}

try {
  gerar("../../web/public/icone.svg", 1024, "../../web/public/icone.png");
  // Placa clara no ensaio. No atalho do celular o sistema recorta os cantos.
  gerar("../icone-de-teste.svg", 1024, "../icone-de-teste.png");
  gerar("../../web/public/icone-atalho.svg", 180, "../../web/public/icone-atalho.png");
} finally {
  rmSync(pasta, { recursive: true, force: true });
}
