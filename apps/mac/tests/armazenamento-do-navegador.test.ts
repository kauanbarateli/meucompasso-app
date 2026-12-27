/** Exceções legadas conhecidas; nenhum uso novo guarda dados da conta no navegador. */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isIdentifier, isStringLiteralLikeNode, type Node } from "typescript/ast";
import { expect, it } from "vitest";
import { arvoreDe } from "../../../config/fronteiras/lib/typescript.ts";

/** Inclui identificadores, acesso por colchetes e desestruturação, sem contar comentários. */
function nomesDeArmazenamento(caminho: string, codigo: string): string[] {
  if (!/\b(?:localStorage|sessionStorage|indexedDB)\b/.test(codigo)) return [];
  const nomes: string[] = [];
  function visitar(no: Node) {
    if (isIdentifier(no) || isStringLiteralLikeNode(no)) {
      const texto = (no as Node & { text?: string }).text;
      if (texto && ["localStorage", "sessionStorage", "indexedDB"].includes(texto))
        nomes.push(texto);
    }
    no.forEachChild(visitar);
  }
  visitar(arvoreDe(caminho, codigo));
  return nomes;
}

it.each([
  ["variável", "const s = localStorage; s.setItem('x', 'y')"],
  ["objeto", "window.localStorage.setItem('x', 'y')"],
  ["colchetes", "window['localStorage'].setItem('x', 'y')"],
  ["quebra de linha", "window\n . sessionStorage\n .getItem('x')"],
  ["desestruturação", "const { localStorage: s } = window"],
  ["indexedDB", "const banco = indexedDB.open('x')"],
])("detecta armazenamento por %s", (_caso, codigo) => {
  expect(nomesDeArmazenamento("sonda.ts", codigo)).not.toEqual([]);
});

it("não acrescenta armazenamento do navegador fora dos usos conhecidos", async () => {
  const raiz = fileURLToPath(new URL("../../../", import.meta.url));
  const usos: string[] = [];
  async function arquivosDe(pasta: string): Promise<string[]> {
    const entradas = await readdir(pasta, { withFileTypes: true });
    const partes = await Promise.all(
      entradas.map((item) => {
        const caminho = join(pasta, item.name);
        if (item.isDirectory()) {
          if (["tests", "roteiro", "node_modules", "dist", ".git"].includes(item.name)) return [];
          return arquivosDe(caminho);
        }
        return item.isFile() && /\.[jt]sx?$/.test(item.name) ? [caminho] : [];
      }),
    );
    return partes.flat();
  }
  const arquivos = (
    await Promise.all(["apps", "modules", "packages"].map((p) => arquivosDe(join(raiz, p))))
  ).flat();
  // Não percorre dependências nem testes e faz leituras concorrentes em lotes limitados.
  for (let inicio = 0; inicio < arquivos.length; inicio += 64) {
    const lote = arquivos.slice(inicio, inicio + 64);
    const conteudos = await Promise.all(lote.map((arquivo) => readFile(arquivo, "utf8")));
    for (const [indice, arquivo] of lote.entries()) {
      const caminho = relative(raiz, arquivo);
      if (
        ["apps/web/telas/rascunhos-web.ts", "apps/web/telas/gerenciador-de-rascunhos.ts"].includes(
          caminho,
        )
      )
        continue;
      for (const nome of nomesDeArmazenamento(caminho, conteudos[indice] ?? ""))
        usos.push(`${caminho}:${nome}`);
    }
  }
  expect(usos.sort()).toEqual(
    [
      "apps/mac/pacote/tarefas-do-motor.ts:localStorage",
      "apps/web/telas/conheca/gerar-imagens.ts:sessionStorage",
      ...Array<string>(4).fill("modules/tarefas/lib/retomada.ts:sessionStorage"),
    ].sort(),
  );
});
