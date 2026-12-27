/** Exceções legadas conhecidas; nenhum uso novo guarda dados da conta no navegador. */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("não acrescenta armazenamento do navegador fora dos usos conhecidos", async () => {
  const raiz = fileURLToPath(new URL("../../../", import.meta.url));
  const usos: string[] = [];
  for (const pasta of ["apps", "modules", "packages"]) {
    const arquivos = (await readdir(join(raiz, pasta), { recursive: true, withFileTypes: true }))
      .filter((item) => item.isFile() && /\.[jt]sx?$/.test(item.name))
      .map((item) => join(item.parentPath, item.name));
    for (const arquivo of arquivos) {
      const caminho = relative(raiz, arquivo);
      if (/(^|\/)(tests|roteiro|node_modules|dist)(\/|$)/.test(caminho)) continue;
      const linhas = (await readFile(arquivo, "utf8")).split("\n");
      for (const linha of linhas) {
        if (/\b(?:localStorage|sessionStorage)\s*\./.test(linha))
          usos.push(`${caminho}:${linha.trim()}`);
      }
    }
  }
  expect(usos.sort()).toEqual(
    [
      "apps/mac/pacote/tarefas-do-motor.ts:localStorage.removeItem(`tarefas.origens.$" +
        "{base.conta}`);",
      'apps/web/telas/conheca/gerar-imagens.ts:(estado) => sessionStorage.setItem("roteiro", estado),',
      'modules/tarefas/lib/retomada.ts:const lido = JSON.parse(sessionStorage.getItem(CHAVE) ?? "null");',
      "modules/tarefas/lib/retomada.ts:else sessionStorage.setItem(CHAVE, valor);",
      'modules/tarefas/lib/retomada.ts:if (lido && "conta" in lido) sessionStorage.removeItem(CHAVE);',
      "modules/tarefas/lib/retomada.ts:if (valor === null) sessionStorage.removeItem(CHAVE);",
    ].sort(),
  );
});
