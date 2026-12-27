import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { listarArquivos } from "../lib/arquivos.ts";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));

/** Controles que ainda pertencem a outras frentes; a contagem impede acrescentar outros. */
const excecoes: Record<string, number> = {
  // Estudos está com a Vidraça (VISUAL-CRUS).
  "modules/estudos/interface.tsx:select": 2,
  "modules/estudos/interface.tsx:progress": 2,
  "modules/estudos/interface.tsx:fieldset": 1,
  "modules/estudos/interface.tsx:checkbox": 3,
  "modules/estudos/lib/blocos-do-curso.tsx:progress": 1,
  "modules/estudos/lib/habito-no-curso.tsx:select": 1,
  "modules/estudos/lib/plano-tela.tsx:fieldset": 2,
  "modules/estudos/lib/plano-tela.tsx:checkbox": 2,
  "modules/estudos/lib/sessao-tela.tsx:fieldset": 1,
  "modules/estudos/lib/sessao-tela.tsx:checkbox": 1,
  // Grupos com desativação ou desenhos específicos, fora dos controles atribuídos neste ticket.
  "modules/agenda/interface.tsx:fieldset": 1,
  "modules/agenda/lib/filtro-google.tsx:fieldset": 1,
  "modules/arquivos/interface.tsx:fieldset": 1,
  "modules/arquivos/lib/compor-gmail.tsx:fieldset": 1,
  "modules/arquivos/lib/pesquisa-gmail.tsx:fieldset": 1,
  "modules/biblioteca/lib/livro.tsx:progress": 1,
  "modules/biblioteca/lib/video.tsx:progress": 1,
  "modules/biblioteca/lib/video.tsx:fieldset": 1,
  "modules/captura/lib/janela.tsx:fieldset": 1,
  "modules/clickup/lib/alterar.tsx:fieldset": 1,
  "modules/clickup/lib/publicar.tsx:fieldset": 2,
  "modules/cofre/lib/aberto.tsx:fieldset": 2,
  "modules/conexoes/lib/escolha-da-copia-google.tsx:fieldset": 1,
  "modules/financas/lib/gastos.tsx:fieldset": 1,
  "modules/financas/lib/janela-de-extrato.tsx:fieldset": 1,
  "modules/habitos/lib/janelas.tsx:fieldset": 1,
  "modules/habitos/lib/janelas.tsx:radio": 1,
  "modules/habitos/lib/tela.tsx:progress": 3,
  "modules/tarefas/lib/lista.tsx:fieldset": 1,
  "modules/tarefas/lib/lista.tsx:progress": 1,
};

function controles(texto: string): string[] {
  const fonte = ts.createSourceFile(
    "tela.tsx",
    texto,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const encontrados: string[] = [];
  function visitar(no: ts.Node) {
    if (ts.isJsxOpeningElement(no) || ts.isJsxSelfClosingElement(no)) {
      const nome = no.tagName.getText(fonte);
      if (["select", "fieldset", "progress"].includes(nome)) encontrados.push(nome);
      if (nome === "input") {
        const tipo = no.attributes.properties.find(
          (atributo) => ts.isJsxAttribute(atributo) && atributo.name.getText(fonte) === "type",
        );
        if (tipo && ts.isJsxAttribute(tipo) && tipo.initializer) {
          const valor = ts.isStringLiteral(tipo.initializer)
            ? tipo.initializer.text
            : ts.isJsxExpression(tipo.initializer) &&
                tipo.initializer.expression &&
                ts.isStringLiteral(tipo.initializer.expression)
              ? tipo.initializer.expression.text
              : "";
          if (valor === "checkbox" || valor === "radio") encontrados.push(valor);
        }
      }
    }
    ts.forEachChild(no, visitar);
  }
  visitar(fonte);
  return encontrados;
}

it("reconhece controles nativos sem confundir seletores e peças do produto", () => {
  expect(
    controles(
      `<CampoEscolha /><Grupo /><Selecao /><Radio /><select /><fieldset /><progress /><input type="checkbox" /><input type={'radio'} />`,
    ),
  ).toEqual(["select", "fieldset", "progress", "checkbox", "radio"]);
  expect(controles(`const seletor = 'input[type="radio"]';`)).toEqual([]);
});

it("não acrescenta controles nativos nas telas", () => {
  const excedentes: string[] = [];
  for (const arquivo of listarArquivos(raiz)) {
    if (!arquivo.endsWith(".tsx") || /(^|\/)(tests?|__tests__)\//.test(arquivo)) continue;
    if (!arquivo.startsWith("modules/") && !/^apps\/[^/]+\/telas\//.test(arquivo)) continue;
    const contagem = new Map<string, number>();
    for (const tipo of controles(readFileSync(join(raiz, arquivo), "utf8")))
      contagem.set(tipo, (contagem.get(tipo) ?? 0) + 1);
    for (const [tipo, quantidade] of contagem) {
      const chave = `${arquivo}:${tipo}`;
      if (quantidade > (excecoes[chave] ?? 0)) excedentes.push(`${chave}: ${quantidade}`);
    }
  }
  expect(excedentes).toEqual([]);
});
