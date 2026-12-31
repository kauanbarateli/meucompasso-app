import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { conferirTokensVisuais } from "../lib/tokens-visuais.ts";

it("COR7 aceita palavras estruturais, cálculos próprios e propriedades lógicas", () => {
  const raiz = mkdtempSync(join(tmpdir(), "tokens-cor7-"));
  const criar = (arquivo: string, texto: string) => {
    mkdirSync(dirname(join(raiz, arquivo)), { recursive: true });
    writeFileSync(join(raiz, arquivo), texto);
  };
  try {
    criar(
      "packages/ui/tokens.css",
      ":root { --mc-texto: #111; --mc-espaco: 8px; --mc-traco: 1px; }",
    );
    criar(
      "apps/web/legitimo.css",
      `.exemplo { overflow-wrap: anywhere; text-overflow: ellipsis; word-break: break-word; cursor: pointer; content: ""; text-decoration: line-through; isolation: isolate; border-collapse: collapse; overscroll-behavior: contain; background-size: cover; text-transform: uppercase; hyphens: auto; user-select: text; resize: vertical; border-inline-start-style: dashed; opacity: 1; padding-inline: var(--mc-espaco); margin-block-start: var(--mc-espaco); width: calc(var(--progresso) * 1%); background-size: calc(var(--progresso) * 1%); }`,
    );
    criar(
      "apps/web/legitimo.tsx",
      'export const a = <svg><path fill="var(--mc-texto)" stroke={"currentColor"} strokeWidth={"var(--mc-traco)"} /></svg>;',
    );
    expect(
      conferirTokensVisuais(raiz, [
        "packages/ui/tokens.css",
        "apps/web/legitimo.css",
        "apps/web/legitimo.tsx",
      ]),
    ).toEqual([]);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

it("COR7 recusa literais SVG, grid-gap, propriedade escapada e CSS sem chave final", () => {
  const raiz = mkdtempSync(join(tmpdir(), "tokens-cor7-"));
  const criar = (arquivo: string, texto: string) => {
    mkdirSync(dirname(join(raiz, arquivo)), { recursive: true });
    writeFileSync(join(raiz, arquivo), texto);
  };
  try {
    criar("packages/ui/tokens.css", ":root { --mc-texto: #111; }");
    criar("apps/web/grid.css", ".x { grid-gap: 7px; }");
    criar("apps/web/escape.css", String.raw`.x { c\6f lor: red; }`);
    criar("apps/web/incompleto.css", ".x { color: #abcdef");
    criar(
      "apps/web/atributos.tsx",
      'export const a = <svg><path fill="red" stroke={"#fff"} strokeWidth={2} color={`red`} stopColor={`#123456`} /></svg>;',
    );
    const violacoes = conferirTokensVisuais(raiz, [
      "packages/ui/tokens.css",
      "apps/web/grid.css",
      "apps/web/escape.css",
      "apps/web/incompleto.css",
      "apps/web/atributos.tsx",
    ]);
    for (const [arquivo, alvo] of [
      ["apps/web/grid.css", "grid-gap"],
      ["apps/web/escape.css", "color"],
      ["apps/web/incompleto.css", "color"],
      ...["fill", "stroke", "strokeWidth", "color", "stopColor"].map((atributo) => [
        "apps/web/atributos.tsx",
        `svg.${atributo}`,
      ]),
    ])
      expect(violacoes).toContainEqual(expect.objectContaining({ arquivo, alvo }));
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
