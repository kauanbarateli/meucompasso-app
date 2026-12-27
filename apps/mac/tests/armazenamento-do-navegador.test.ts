/** Exceções legadas conhecidas; nenhum uso novo guarda dados da conta no navegador. */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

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
      for (const linha of (conteudos[indice] ?? "").split("\n")) {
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
