import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { listarArquivos } from "../lib/arquivos.ts";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));

/** Controles que ainda pertencem a outras frentes; a contagem impede acrescentar outros. */
const excecoes: Record<string, number> = {
  // Restam grupos e barras na base; retirar estas entradas quando forem substituídos.
  "modules/estudos/interface.tsx:progress": 2,
  "modules/estudos/interface.tsx:fieldset": 1,
  "modules/estudos/lib/blocos-do-curso.tsx:progress": 1,
  "modules/estudos/lib/plano-tela.tsx:fieldset": 2,
  "modules/estudos/lib/sessao-tela.tsx:fieldset": 1,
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
  // Dois grupos nativos ainda estão presentes na base; a alteração do Cofre pertence à sua frente.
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

/** Oculta comentários e textos sem alterar os índices usados para ler os atributos originais. */
function controles(texto: string): string[] {
  const codigo = texto.replace(
    /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'|`(?:\\[\s\S]|[^`\\])*`/g,
    (trecho) => trecho.replace(/[^\r\n]/g, " "),
  );
  const encontrados: string[] = [];
  for (const achado of codigo.matchAll(/<(select|fieldset|progress|input)\b/g)) {
    const nome = achado[1];
    const indice = achado.index ?? 0;
    if (!nome) continue;
    if (nome !== "input") {
      encontrados.push(nome);
      continue;
    }
    // O sinal de uma função dentro de {...} não fecha a tag. Strings já estão ocultas.
    let profundidade = 0;
    let fim = indice + achado[0].length;
    for (; fim < codigo.length; fim++) {
      const caractere = codigo[fim];
      if (caractere === "{") profundidade++;
      else if (caractere === "}") profundidade--;
      else if (caractere === ">" && profundidade === 0) break;
    }
    const atributos = codigo.slice(indice + achado[0].length, fim);
    for (const atributo of atributos.matchAll(/(?<![\w-])type\s*=/g)) {
      const inicio = indice + achado[0].length + (atributo.index ?? 0) + atributo[0].length;
      const valor = /^\s*(?:\{\s*)?(["'])(checkbox|radio)\1/.exec(texto.slice(inicio));
      if (valor?.[2]) encontrados.push(valor[2]);
    }
  }
  return encontrados;
}

it("reconhece controles nativos sem confundir seletores, comentários ou peças do produto", () => {
  expect(
    controles(
      `<CampoEscolha /><Grupo /><Selecao /><Radio /><select /><fieldset /><progress /><input type="checkbox" /><input type={'radio'} />`,
    ),
  ).toEqual(["select", "fieldset", "progress", "checkbox", "radio"]);
  expect(
    controles(
      [
        `const seletor = 'input[type="radio"]';`,
        `const texto = "<select /><input type='radio' />";`,
        "const modelo = `<fieldset /><progress />`;",
        `// <input type="checkbox" />`,
        `/* <select /> */`,
        `<Selecao rotulo="<input type='checkbox' />" />`,
        `<input data-texto='type="radio"' type="text" />`,
      ].join("\n"),
    ),
  ).toEqual([]);
  expect(
    controles(`<input
 onChange={() => acao()}
 type = { "checkbox" } /><input
 type='radio' />`),
  ).toEqual(["checkbox", "radio"]);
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
