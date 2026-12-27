import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { listarArquivos } from "../lib/arquivos.ts";

it("as telas não chamam diálogos nativos que bloqueiam o Mac", () => {
  const raiz = resolve(import.meta.dirname, "../../..");
  const chamadas: string[] = [];
  for (const arquivo of listarArquivos(raiz)) {
    if (
      !/^(modules\/|apps\/web\/telas\/|apps\/mac\/pacote\/)/.test(arquivo) ||
      !/\.[jt]sx?$/.test(arquivo)
    )
      continue;
    const fonte = ts.createSourceFile(
      arquivo,
      readFileSync(resolve(raiz, arquivo), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      arquivo.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visitar = (no: ts.Node) => {
      if (ts.isCallExpression(no)) {
        const alvo = no.expression;
        const nome = ts.isIdentifier(alvo)
          ? alvo.text
          : ts.isPropertyAccessExpression(alvo)
            ? alvo.name.text
            : "";
        if (["confirm", "alert", "prompt"].includes(nome))
          chamadas.push(
            `${arquivo}:${fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1}`,
          );
      }
      ts.forEachChild(no, visitar);
    };
    visitar(fonte);
  }
  expect(chamadas).toEqual([]);
});
