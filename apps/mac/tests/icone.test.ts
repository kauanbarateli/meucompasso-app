import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const ler = (caminho: string) => readFileSync(new URL(`../../../${caminho}`, import.meta.url));
const produto = JSON.parse(ler("produto.json").toString()) as { brand: { icon: string } };
const desenho = `apps/web/public/${produto.brand.icon.replace(/^\.\//, "")}`;
const svg = ler(desenho).toString();

it("o ícone usa o símbolo da assinatura, sem redesenho", () => {
  const assinatura = ler("apps/web/public/assinatura.svg").toString();
  for (const nome of ["Vector", "Vector_2"]) {
    const caminho = new RegExp(`id="${nome}" d="([^"]+)"`).exec(assinatura)?.[1];
    expect(caminho).toBeTruthy();
    expect(svg).toContain(`d="${caminho}"`);
  }
});

it.each([
  [desenho.replace(/\.svg$/, ".png"), 1024],
  [desenho.replace(/\.svg$/, "-atalho.png"), 180],
  ["apps/mac/icone-de-teste.png", 1024],
])("%s saiu do desenho atual", (caminho, lado) => {
  const png = ler(caminho);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([lado, lado]);
  // O gerador grava no PNG o resumo do SVG; mudar o desenho sem gerar de novo falha aqui.
  const resumo = createHash("sha256").update(svg).digest("hex");
  expect(png.includes(`tEXtorigem\0${resumo}`, 0, "latin1")).toBe(true);
});
