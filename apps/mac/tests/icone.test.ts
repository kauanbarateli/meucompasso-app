import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const ler = (caminho: string) => readFileSync(new URL(`../../../${caminho}`, import.meta.url));
const produto = JSON.parse(ler("produto.json").toString()) as {
  brand: { icon: string; wordmark: string };
};
const arquivoPublico = (caminho: string) => `apps/web/public/${caminho.replace(/^\.\//, "")}`;
const desenho = arquivoPublico(produto.brand.icon);
const atalho = desenho.replace(/\.svg$/, "-atalho.svg");
const teste = "apps/mac/icone-de-teste.svg";

const caminhos = (svg: string) =>
  Array.from(svg.matchAll(/<path\b[^>]*\sd="([^"]+)"/g), (parte) => parte[1]);

it("os ícones usam as duas velas e o casco da assinatura, sem redesenho", () => {
  const assinatura = ler(arquivoPublico(produto.brand.wordmark)).toString();
  expect(assinatura).toContain('viewBox="0 0 187.5 44"');
  const simbolo = caminhos(assinatura).slice(0, 3);
  expect(simbolo).toHaveLength(3);
  for (const arquivo of [desenho, atalho, teste]) {
    expect(caminhos(ler(arquivo).toString())).toEqual(simbolo);
  }
});

it("a placa de teste é clara e o atalho deixa o recorte para o sistema", () => {
  expect(ler(desenho).toString()).toContain('rx="15" fill="#304BC6"');
  expect(ler(teste).toString()).toContain('rx="15" fill="#F8F8F4"');
  expect(ler(atalho).toString()).toContain('rx="0" fill="#304BC6"');
});

it.each([
  [desenho, 1024],
  [atalho, 180],
  [teste, 1024],
] as const)("%s deu origem ao PNG atual", (arquivo, lado) => {
  const png = ler(arquivo.replace(/\.svg$/, ".png"));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([lado, lado]);
  // Cada placa tem um original próprio. Trocar só um deles exige gerar de novo.
  const resumo = createHash("sha256").update(ler(arquivo)).digest("hex");
  expect(png.includes(`tEXtorigem\0${resumo}`, 0, "latin1")).toBe(true);
});
