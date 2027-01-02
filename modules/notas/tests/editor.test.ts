import { type Command, EditorState, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import { type Documento, escreverDocumento, lerDocumento } from "../dominio.ts";
import { ativos, COMANDOS, type Formato } from "../lib/comandos-do-editor.ts";
import { paraOEditor, paraOGuardado } from "../lib/esquema.ts";

const completo: Documento = {
  version: 1,
  blocks: [
    { type: "heading", level: 1, content: [{ text: "Roteiro" }] },
    { type: "heading", level: 2, content: [{ text: "Abertura" }] },
    {
      type: "paragraph",
      content: [
        { text: "Uma linha\noutra, com " },
        { text: "negrito", bold: true },
        { text: " e " },
        { text: "um link", italic: true, link: "https://exemplo.invalid/a" },
      ],
    },
    { type: "quote", content: [{ text: "Comparar os custos." }] },
    { type: "code", text: "const a = 1;\nconst b = 2;" },
    { type: "bullet_list", items: [[{ text: "um" }], [{ text: "dois" }]] },
    { type: "ordered_list", items: [[{ text: "primeiro" }]] },
  ],
};

describe("o documento guardado e o editor", () => {
  it("vão e voltam sem perder nem inventar nada", () => {
    const volta = paraOGuardado(paraOEditor(completo));

    expect(volta).toEqual(completo);
    expect("documento" in lerDocumento(escreverDocumento(volta.blocks))).toBe(true);
  });

  it("um documento sem bloco abre com um parágrafo vazio para escrever", () => {
    expect(paraOGuardado(paraOEditor({ version: 1, blocks: [] })).blocks).toEqual([
      { type: "paragraph", content: [] },
    ]);
  });
});

/** Um parágrafo com o cursor dentro. */
function comCursor(documento: Documento) {
  const doc = paraOEditor(documento);
  return EditorState.create({ doc, selection: TextSelection.atStart(doc) });
}

function aplicar(estado: EditorState, comando: Command) {
  let seguinte = estado;
  comando(estado, (tr) => {
    seguinte = estado.apply(tr);
  });
  return seguinte;
}

const paragrafo: Documento = {
  version: 1,
  blocks: [{ type: "paragraph", content: [{ text: "Linha" }] }],
};
const tipos = (estado: EditorState) => paraOGuardado(estado.doc).blocks.map(({ type }) => type);

describe("a barra", () => {
  it.each([
    ["titulo", "heading"],
    ["citacao", "quote"],
    ["codigo", "code"],
    ["lista", "bullet_list"],
    ["numerada", "ordered_list"],
  ] as [Formato, string][])("o botão %s liga e desliga", (formato, tipo) => {
    const ligado = aplicar(comCursor(paragrafo), COMANDOS[formato]);

    expect(tipos(ligado)).toEqual([tipo]);
    expect(ativos(ligado).has(formato)).toBe(true);
    expect(tipos(aplicar(ligado, COMANDOS[formato]))).toEqual(["paragraph"]);
  });

  it("de lista para título, o item sai da lista", () => {
    const lista = aplicar(comCursor(paragrafo), COMANDOS.lista);

    expect(tipos(aplicar(lista, COMANDOS.titulo))).toEqual(["heading"]);
  });

  it("de título para lista, o título vira item", () => {
    const titulo = aplicar(comCursor(paragrafo), COMANDOS.titulo);

    expect(tipos(aplicar(titulo, COMANDOS.numerada))).toEqual(["ordered_list"]);
  });

  it("de uma lista para a outra, troca o tipo", () => {
    const lista = aplicar(comCursor(paragrafo), COMANDOS.lista);

    expect(tipos(aplicar(lista, COMANDOS.numerada))).toEqual(["ordered_list"]);
  });
});
