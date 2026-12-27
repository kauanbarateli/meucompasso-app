/** O que a barra e as teclas fazem. Sem tela: recebe o estado e devolve a mudança. */
import { setBlockType, toggleMark } from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import type { NodeType } from "prosemirror-model";
import { liftListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { esquema } from "./esquema.ts";

const { nodes, marks } = esquema;

export type Formato =
  "titulo" | "subtitulo" | "negrito" | "italico" | "lista" | "numerada" | "citacao" | "codigo";

/** A lista em que o cursor está, se estiver em uma. */
function listaEmVolta({ selection }: EditorState) {
  const { $from } = selection;
  for (let nivel = $from.depth; nivel > 0; nivel -= 1) {
    const no = $from.node(nivel);
    if (no.type === nodes.bullet_list || no.type === nodes.ordered_list) {
      return { tipo: no.type, posicao: $from.before(nivel) };
    }
  }
  return null;
}

/** Junta dois comandos numa mudança só, para um desfazer único. */
function emSeguida(primeiro: Command, depois: Command): Command {
  return (estado, despachar) => {
    let mudanca: Transaction | undefined;
    if (!primeiro(estado, (tr) => (mudanca = tr))) return depois(estado, despachar);
    const feita = mudanca as Transaction;
    depois(estado.apply(feita), (tr) => {
      for (const passo of tr.steps) feita.step(passo);
    });
    despachar?.(feita);
    return true;
  };
}

/** Título, citação e código: o mesmo botão volta a parágrafo. Na lista, o item sai dela antes. */
function alternarBloco(tipo: NodeType, atributos: { level: number } | null = null): Command {
  return (estado, despachar) => {
    const { parent } = estado.selection.$from;
    const jaE = parent.type === tipo && (!atributos || parent.attrs.level === atributos.level);
    const mudar = setBlockType(jaE ? nodes.paragraph : tipo, jaE ? null : atributos);
    return listaEmVolta(estado)
      ? emSeguida(liftListItem(nodes.list_item), mudar)(estado, despachar)
      : mudar(estado, despachar);
  };
}

function alternarLista(tipo: NodeType): Command {
  return (estado, despachar) => {
    const lista = listaEmVolta(estado);
    if (lista?.tipo === tipo) return liftListItem(nodes.list_item)(estado, despachar);
    if (lista) {
      despachar?.(estado.tr.setNodeMarkup(lista.posicao, tipo));
      return true;
    }
    const emParagrafo = setBlockType(nodes.paragraph);
    return estado.selection.$from.parent.type === nodes.paragraph
      ? wrapInList(tipo)(estado, despachar)
      : emSeguida(emParagrafo, wrapInList(tipo))(estado, despachar);
  };
}

/** Uma quebra de linha no mesmo bloco. No código ela é texto. */
const quebrarLinha: Command = (estado, despachar) => {
  const { parent } = estado.selection.$from;
  despachar?.(
    (parent.type.spec.code
      ? estado.tr.insertText("\n")
      : estado.tr.replaceSelectionWith(nodes.hard_break.create())
    ).scrollIntoView(),
  );
  return true;
};

export const COMANDOS: Record<Formato, Command> = {
  titulo: alternarBloco(nodes.heading, { level: 1 }),
  subtitulo: alternarBloco(nodes.heading, { level: 2 }),
  negrito: toggleMark(marks.strong),
  italico: toggleMark(marks.em),
  lista: alternarLista(nodes.bullet_list),
  numerada: alternarLista(nodes.ordered_list),
  citacao: alternarBloco(nodes.quote),
  codigo: alternarBloco(nodes.code),
};

/** As teclas usuais do Mac. Tab fica de fora: o teclado sai do editor por ela. */
export const TECLAS: Record<string, Command> = {
  "Mod-z": undo,
  "Shift-Mod-z": redo,
  "Mod-b": COMANDOS.negrito,
  "Mod-i": COMANDOS.italico,
  "Mod-Alt-1": COMANDOS.titulo,
  "Mod-Alt-2": COMANDOS.subtitulo,
  "Shift-Mod-7": COMANDOS.numerada,
  "Shift-Mod-8": COMANDOS.lista,
  "Shift-Mod-9": COMANDOS.citacao,
  "Mod-Alt-c": COMANDOS.codigo,
  "Shift-Enter": quebrarLinha,
  Enter: splitListItem(nodes.list_item),
};

export function ativos(estado: EditorState): ReadonlySet<Formato | "link"> {
  const { from, to, empty, $from } = estado.selection;
  const conjunto = new Set<Formato | "link">();
  for (const [nome, tipo] of [
    ["negrito", marks.strong],
    ["italico", marks.em],
    ["link", marks.link],
  ] as const) {
    const tem = empty
      ? tipo.isInSet(estado.storedMarks ?? $from.marks())
      : estado.doc.rangeHasMark(from, to, tipo);
    if (tem) conjunto.add(nome);
  }
  const bloco = $from.parent;
  if (bloco.type === nodes.heading) {
    conjunto.add(bloco.attrs.level === 1 ? "titulo" : "subtitulo");
  }
  if (bloco.type === nodes.quote) conjunto.add("citacao");
  if (bloco.type === nodes.code) conjunto.add("codigo");
  const lista = listaEmVolta(estado);
  if (lista) conjunto.add(lista.tipo === nodes.bullet_list ? "lista" : "numerada");
  return conjunto;
}
