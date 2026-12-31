/**
 * O que o editor sabe representar, igual ao que o documento guardado aceita, e as idas e voltas
 * entre os dois. O que não está no esquema não entra, nem colado.
 */
import { DOMParser as Leitor, type Mark, type Node, Schema, Slice } from "prosemirror-model";
import {
  type Bloco,
  type Documento,
  linkPermitido,
  type Trecho,
  VERSAO_DO_DOCUMENTO,
} from "../dominio.ts";

/** Controle que não seja quebra de linha ou tabulação, e metade solta de um par substituto. */
const FORA_DO_TEXTO = /[^\P{Cc}\n\t]|\p{Cs}/gu;
export const limparTexto = (texto: string) =>
  texto.replaceAll("\r\n", "\n").replace(FORA_DO_TEXTO, "");

export const esquema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    heading: {
      group: "block",
      content: "inline*",
      defining: true,
      attrs: { level: { default: 1, validate: "number" } },
      parseDOM: [
        { tag: "[data-nivel='1']", priority: 60, attrs: { level: 1 } },
        { tag: "[data-nivel='2']", priority: 60, attrs: { level: 2 } },
        { tag: "h1", attrs: { level: 1 } },
        ...["h2", "h3", "h4", "h5", "h6"].map((tag) => ({ tag, attrs: { level: 2 } })),
      ],
      // A página já tem o seu h1: o título da nota é h2 e o subtítulo, h3.
      toDOM: (no) => [no.attrs.level === 1 ? "h2" : "h3", { "data-nivel": no.attrs.level }, 0],
    },
    quote: {
      group: "block",
      content: "inline*",
      defining: true,
      parseDOM: [{ tag: "blockquote" }],
      toDOM: () => ["blockquote", 0],
    },
    code: {
      group: "block",
      content: "text*",
      marks: "",
      code: true,
      defining: true,
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", ["code", 0]],
    },
    bullet_list: {
      group: "block",
      content: "list_item+",
      parseDOM: [{ tag: "ul" }],
      toDOM: () => ["ul", 0],
    },
    ordered_list: {
      group: "block",
      content: "list_item+",
      parseDOM: [{ tag: "ol" }],
      toDOM: () => ["ol", 0],
    },
    // Um parágrafo por item: o documento guardado não tem lista dentro de lista.
    list_item: {
      content: "paragraph",
      defining: true,
      parseDOM: [{ tag: "li" }],
      toDOM: () => ["li", 0],
    },
    text: { group: "inline" },
    hard_break: {
      group: "inline",
      inline: true,
      selectable: false,
      parseDOM: [{ tag: "br" }],
      toDOM: () => ["br"],
    },
  },
  marks: {
    link: {
      inclusive: false,
      attrs: { href: { validate: "string" } },
      parseDOM: [
        {
          tag: "a[href]",
          getAttrs(elemento) {
            const href = elemento.getAttribute("href");
            return linkPermitido(href) ? { href } : false;
          },
        },
      ],
      toDOM: (marca) => ["a", { href: marca.attrs.href, rel: "noopener noreferrer" }, 0],
    },
    strong: {
      parseDOM: [
        { tag: "strong" },
        { tag: "b", getAttrs: (elemento) => elemento.style.fontWeight !== "normal" && null },
        { style: "font-weight=bold" },
        { style: "font-weight=700" },
      ],
      toDOM: () => ["strong", 0],
    },
    em: {
      parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }],
      toDOM: () => ["em", 0],
    },
  },
});

const { nodes, marks } = esquema;

function marcasDe({ bold, italic, link }: Trecho) {
  const lista: Mark[] = [];
  if (link) lista.push(marks.link.create({ href: link }));
  if (bold) lista.push(marks.strong.create());
  if (italic) lista.push(marks.em.create());
  return lista;
}

function linha(trechos: Trecho[]) {
  return trechos.flatMap((trecho) =>
    trecho.text
      .split("\n")
      .flatMap((parte, posicao) => [
        ...(posicao ? [nodes.hard_break.create()] : []),
        ...(parte ? [esquema.text(parte, marcasDe(trecho))] : []),
      ]),
  );
}

function noDoBloco(bloco: Bloco): Node {
  if (bloco.type === "code") {
    return nodes.code.create(null, bloco.text ? esquema.text(bloco.text) : null);
  }
  if (bloco.type === "bullet_list" || bloco.type === "ordered_list") {
    return nodes[bloco.type].create(
      null,
      bloco.items.map((item) =>
        nodes.list_item.create(null, nodes.paragraph.create(null, linha(item))),
      ),
    );
  }
  if (bloco.type === "heading") {
    return nodes.heading.create({ level: bloco.level }, linha(bloco.content));
  }
  return nodes[bloco.type].create(null, linha(bloco.content));
}

/** O documento guardado, como o editor o mostra. Sem bloco nenhum, um parágrafo vazio. */
export function paraOEditor(documento: Documento): Node {
  const blocos = documento.blocks.map(noDoBloco);
  return nodes.doc.create(null, blocos.length ? blocos : nodes.paragraph.create());
}

function trechosDe(no: Node): Trecho[] {
  const trechos: Trecho[] = [];
  no.forEach((filho) => {
    const texto = filho.type === nodes.hard_break ? "\n" : limparTexto(filho.text ?? "");
    if (!texto) return;
    const trecho: Trecho = { text: texto };
    for (const marca of filho.marks) {
      if (marca.type === marks.strong) trecho.bold = true;
      else if (marca.type === marks.em) trecho.italic = true;
      else if (linkPermitido(marca.attrs.href)) trecho.link = marca.attrs.href;
    }
    const anterior = trechos.at(-1);
    if (
      anterior &&
      anterior.bold === trecho.bold &&
      anterior.italic === trecho.italic &&
      anterior.link === trecho.link
    ) {
      anterior.text += texto;
    } else trechos.push(trecho);
  });
  return trechos;
}

function blocoDoNo(no: Node): Bloco {
  if (no.type === nodes.code) return { type: "code", text: limparTexto(no.textContent) };
  if (no.type === nodes.bullet_list || no.type === nodes.ordered_list) {
    return {
      type: no.type === nodes.bullet_list ? "bullet_list" : "ordered_list",
      items: no.content.content.map((item) => trechosDe(item.child(0))),
    };
  }
  if (no.type === nodes.heading) {
    return { type: "heading", level: no.attrs.level === 1 ? 1 : 2, content: trechosDe(no) };
  }
  return { type: no.type === nodes.quote ? "quote" : "paragraph", content: trechosDe(no) };
}

export const paraOGuardado = (no: Node): Documento => ({
  version: VERSAO_DO_DOCUMENTO,
  blocks: no.content.content.map(blocoDoNo),
});

/**
 * O HTML colado é lido num documento à parte, onde nada roda nem carrega, e só passa o que o
 * esquema reconhece. Nada dele é escrito na página.
 */
export function pedacoDoHtml(html: string): Slice {
  const lido = new window.DOMParser().parseFromString(html, "text/html");
  return Leitor.fromSchema(esquema).parseSlice(lido.body);
}

export function pedacoDoTexto(texto: string): Slice {
  const paragrafos = limparTexto(texto)
    .split("\n")
    .map((parte) => nodes.paragraph.create(null, parte ? esquema.text(parte) : null));
  return Slice.maxOpen(nodes.doc.create(null, paragrafos).content);
}
