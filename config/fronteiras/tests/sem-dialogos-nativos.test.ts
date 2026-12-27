import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { listarArquivos } from "../lib/arquivos.ts";

/** Conserva os deslocamentos e as linhas, sem interpretar mensagens como código. */
function chamadasNativas(texto: string): { nome: string; linha: number }[] {
  const codigo = texto.replace(
    /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'|`(?:\\[^\r\n]|[^`\\\r\n])*`/g,
    (trecho) => trecho.replace(/[^\r\n]/g, " "),
  );
  const chamadas: { nome: string; linha: number }[] = [];
  for (const achado of codigo.matchAll(/(?<![\w$])(confirm|alert|prompt)\s*\(/g)) {
    const antes = codigo.slice(0, achado.index).trimEnd();
    if (/\bfunction\s*\*?\s*$/.test(antes)) continue;
    if (antes.endsWith(".")) {
      const receptor = antes.slice(0, -1).trimEnd();
      const global = /(?<![\w$])(?:window|globalThis)$/.exec(receptor);
      if (!global) continue;
      const anterior = receptor.slice(0, global.index).trimEnd();
      if (anterior.endsWith(".")) continue;
    }
    chamadas.push({
      nome: achado[1] ?? "",
      linha: codigo.slice(0, achado.index).split("\n").length,
    });
  }
  return chamadas;
}

it("reconhece chamadas nativas e não confunde textos, comentários ou outros métodos", () => {
  const codigo = [
    'const aviso = "window.confirm(1)";',
    "const aspas = 'alert(2)';",
    "const modelo = `prompt(3)`;",
    "// confirm(4)",
    "/* window.alert(5) */",
    "objeto.confirm(6); objeto . alert(7); outro.prompt(8);",
    "function confirm() {} function* alert() {}",
    "confirm (9); window . alert(10); globalThis.prompt(11);",
    "objeto.window.confirm(12); meuconfirm(13);",
    "return window.confirm(14); await globalThis.alert(15);",
  ].join("\n");
  expect(chamadasNativas(codigo)).toEqual([
    { nome: "confirm", linha: 8 },
    { nome: "alert", linha: 8 },
    { nome: "prompt", linha: 8 },
    { nome: "confirm", linha: 10 },
    { nome: "alert", linha: 10 },
  ]);
  expect(chamadasNativas('const texto = "inacabado\nalert(1);\n"outro";')).toEqual([
    { nome: "alert", linha: 2 },
  ]);
});

it("as telas não chamam diálogos nativos que bloqueiam o Mac", () => {
  const raiz = resolve(import.meta.dirname, "../../..");
  const chamadas: string[] = [];
  for (const arquivo of listarArquivos(raiz)) {
    if (
      !/^(modules\/|apps\/web\/telas\/|apps\/mac\/pacote\/)/.test(arquivo) ||
      !/\.[jt]sx?$/.test(arquivo)
    )
      continue;
    const texto = readFileSync(resolve(raiz, arquivo), "utf8");
    for (const chamada of chamadasNativas(texto)) chamadas.push(`${arquivo}:${chamada.linha}`);
  }
  expect(chamadas).toEqual([]);
});
