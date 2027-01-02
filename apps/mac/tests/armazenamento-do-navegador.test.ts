/** Exceções legadas conhecidas; nenhum uso novo guarda dados da conta no navegador. */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  isStringLiteralLikeNode,
  type Node,
} from "typescript/ast";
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

/** O uso legado da chave de conta só pode removê-la, nunca gravá-la. */
function metodosDaChaveLegada(codigo: string): string[] {
  const metodos: string[] = [];
  function visitar(no: Node) {
    if (isCallExpression(no)) {
      const expressao = (no as Node & { expression: Node }).expression;
      if (isPropertyAccessExpression(expressao)) {
        const acesso = expressao as Node & { expression: Node; name: Node & { text: string } };
        if (isIdentifier(acesso.expression) && acesso.expression.text === "localStorage")
          metodos.push(acesso.name.text);
      }
    }
    no.forEachChild(visitar);
  }
  visitar(arvoreDe("chave-legada.ts", codigo));
  return metodos;
}

it("a exceção legada só admite remoção", () => {
  expect(metodosDaChaveLegada("localStorage.removeItem(chave)")).toEqual(["removeItem"]);
  expect(metodosDaChaveLegada("localStorage.setItem(chave, valor)")).not.toEqual(["removeItem"]);
});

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
          if (["tests", "roteiro", "node_modules", "dist", ".git", ".next"].includes(item.name))
            return [];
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
      const codigo = conteudos[indice] ?? "";
      if (caminho === "apps/mac/pacote/tarefas-do-motor.ts")
        expect(metodosDaChaveLegada(codigo)).toEqual(["removeItem"]);
      for (const nome of nomesDeArmazenamento(caminho, codigo)) usos.push(`${caminho}:${nome}`);
    }
  }
  expect(usos.sort()).toEqual(
    [
      "apps/mac/pacote/tarefas-do-motor.ts:localStorage",
      "apps/web/telas/conheca/gerar-imagens.ts:sessionStorage",
      // O roteiro da chave do ClickUp só lê os dois, para conferir que ela não ficou guardada.
      "apps/web/roteiro-conexoes/clickup-chave.spec.ts:localStorage",
      "apps/web/roteiro-conexoes/clickup-chave.spec.ts:sessionStorage",
      "apps/mac/local/tela/clickup-janela.spec.tsx:localStorage",
      "apps/mac/local/tela/clickup-janela.spec.tsx:sessionStorage",
      // Identificadores aleatórios por tipo retomam o envio, sem conta, título ou valor;
      // são removidos ao salvar, pular e sair.
      ...Array<string>(3).fill("apps/web/telas/primeiro-envio.ts:sessionStorage"),
      ...Array<string>(4).fill("modules/tarefas/lib/retomada.ts:sessionStorage"),
      // Chave fixa, sem conta nem conteúdo: quem veio do aplicativo e conecta o Google no
      // meio da configuração volta por uma carga inteira. Some no fim, ao sair e na entrada.
      ...Array<string>(3).fill("apps/web/telas/marca-do-aplicativo.ts:sessionStorage"),
      // Só "Mês", "Semana" ou "Dia": a visão da Agenda neste aparelho, sem conta, data nem conteúdo.
      ...Array<string>(2).fill("modules/agenda/lib/visoes.tsx:localStorage"),
    ].sort(),
  );
});
