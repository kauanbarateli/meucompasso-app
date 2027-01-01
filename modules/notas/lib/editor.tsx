/**
 * O editor de uma nota e a barra dele. Lê o documento ao montar e, daí em diante, é ele quem
 * manda no texto: resposta atrasada do serviço não troca o que está escrito nem move o cursor.
 */
import { Botao, Campo } from "@app/ui";
import { baseKeymap } from "prosemirror-commands";
import { history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Slice } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Documento, escreverDocumento, linkPermitido } from "../dominio.ts";
import { type AcaoDoEditor, BarraDoEditor } from "./barra.tsx";
import { ativos, COMANDOS, TECLAS } from "./comandos-do-editor.ts";
import {
  esquema,
  limparTexto,
  paraOEditor,
  paraOGuardado,
  pedacoDoHtml,
  pedacoDoTexto,
} from "./esquema.ts";

function colar(vista: EditorView, dados: DataTransfer | null) {
  const texto = dados?.getData("text/plain") ?? "";
  const html = dados?.getData("text/html") ?? "";
  const { $from } = vista.state.selection;
  // No código, o que se cola é texto, como veio.
  if ($from.parent.type.spec.code) {
    vista.dispatch(vista.state.tr.insertText(limparTexto(texto)).scrollIntoView());
    return;
  }
  const pedaco: Slice = html ? pedacoDoHtml(html) : pedacoDoTexto(texto);
  vista.dispatch(vista.state.tr.replaceSelection(pedaco).scrollIntoView());
}

export function Editor({
  children,
  documento,
  rotulo,
  descritoPor,
  parado = false,
  atualizar = false,
  enderecoDoLink,
  aoMudar,
}: {
  children: ReactNode;
  documento: Documento;
  rotulo: string;
  descritoPor?: string | undefined;
  /** O texto está à vista e não se edita. */
  parado?: boolean;
  atualizar?: boolean;
  enderecoDoLink: RefObject<string>;
  aoMudar: (conteudo: string) => void;
}) {
  const base = useId();
  const lugar = useRef<HTMLDivElement>(null);
  const vista = useRef<EditorView | null>(null);
  const ouvir = useRef(aoMudar);
  ouvir.current = aoMudar;
  const inicial = useRef({ documento, rotulo, descritoPor });
  const recebido = useRef(documento);
  const [estado, setEstado] = useState<EditorState | null>(null);
  const [link, setLink] = useState<{ valor: string; erro: string | null } | null>(null);
  const campoDoLink = useRef<HTMLDivElement>(null);

  // A referência pertence à nota aberta e não muda durante esta montagem.
  // biome-ignore lint/correctness/useExhaustiveDependencies: o editor é montado uma vez.
  useEffect(() => {
    const alvo = lugar.current;
    if (!alvo) return;
    const { documento, rotulo, descritoPor } = inicial.current;
    const editor = new EditorView(alvo, {
      state: EditorState.create({
        doc: paraOEditor(documento),
        plugins: [
          history(),
          keymap({
            ...TECLAS,
            "Mod-k": () => {
              setLink({ valor: enderecoDoLink.current, erro: null });
              return true;
            },
          }),
          keymap(baseKeymap),
        ],
      }),
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": rotulo,
        ...(descritoPor && { "aria-describedby": descritoPor }),
      },
      handleDOMEvents: {
        // Antes de o editor ler a área de transferência à maneira dele.
        paste(atual, evento) {
          evento.preventDefault();
          colar(atual, evento.clipboardData);
          return true;
        },
        // Arrastar dentro do texto vale; de fora, não entra nada.
        drop(atual, evento) {
          if (atual.dragging) return false;
          evento.preventDefault();
          return true;
        },
      },
      dispatchTransaction(mudanca) {
        const seguinte = editor.state.apply(mudanca);
        editor.updateState(seguinte);
        setEstado(seguinte);
        if (mudanca.docChanged) {
          ouvir.current(escreverDocumento(paraOGuardado(seguinte.doc).blocks));
        }
      },
    });
    vista.current = editor;
    setEstado(editor.state);
    return () => {
      if (atualizar) inicial.current.documento = paraOGuardado(editor.state.doc);
      vista.current = null;
      editor.destroy();
    };
  }, []);

  // Uma edição externa confirmada troca o documento sem desmontar a folha, roubar
  // o foco ou deixar o Desfazer escrever o arquivo anterior sobre o novo.
  useLayoutEffect(() => {
    const editor = vista.current;
    if (!atualizar || !editor || documento === recebido.current) return;
    recebido.current = documento;
    inicial.current.documento = documento;
    const { doc: anterior, selection, plugins } = editor.state;
    const doc = paraOEditor(documento);
    const inicio = anterior.content.findDiffStart(doc.content);
    if (inicio === null) return;
    const fim = anterior.content.findDiffEnd(doc.content);
    const destino = (posicao: number) => {
      const depois =
        fim && posicao > inicio && posicao >= fim.a ? posicao + fim.b - fim.a : posicao;
      return doc.resolve(Math.max(0, Math.min(depois, doc.content.size)));
    };
    const proximo = EditorState.create({
      doc,
      plugins,
      selection: TextSelection.between(destino(selection.anchor), destino(selection.head)),
    });
    const painel = editor.dom.closest(".casca-conteudo");
    const topo = painel?.scrollTop;
    editor.updateState(proximo);
    setEstado(proximo);
    if (painel && topo !== undefined) painel.scrollTop = topo;
  }, [atualizar, documento]);

  useEffect(() => {
    vista.current?.setProps({ editable: () => !parado });
  }, [parado]);

  const pedindoLink = link !== null;
  useEffect(() => {
    if (pedindoLink) campoDoLink.current?.querySelector("input")?.focus();
  }, [pedindoLink]);

  const marcados = estado ? ativos(estado) : new Set<string>();

  function executar(formato: AcaoDoEditor) {
    const editor = vista.current;
    if (!editor || parado) return;
    if (formato === "link") {
      if (link) fecharLink();
      else setLink({ valor: enderecoDoLink.current, erro: null });
      return;
    }
    const comando =
      formato === "desfazer" ? undo : formato === "refazer" ? redo : COMANDOS[formato];
    comando(editor.state, editor.dispatch, editor);
    editor.focus();
  }

  function fecharLink() {
    setLink(null);
    vista.current?.focus();
  }

  /** Sem seleção, o trecho do link em que o cursor está. */
  function alcanceDoLink(atual: EditorState) {
    const { from, to, empty, $from } = atual.selection;
    if (!empty) return { de: from, ate: to };
    const marca = esquema.marks.link.isInSet($from.marks());
    if (!marca) return null;
    let de = from;
    let ate = from;
    const temEm = (posicao: number) =>
      atual.doc.rangeHasMark(posicao, posicao + 1, esquema.marks.link);
    while (de > $from.start() && temEm(de - 1)) de -= 1;
    while (ate < $from.end() && temEm(ate)) ate += 1;
    return { de, ate };
  }

  function aplicarLink() {
    const editor = vista.current;
    if (!editor || !link || parado) return;
    const endereco = link.valor.trim();
    if (!linkPermitido(endereco)) {
      setLink({ ...link, erro: "Use um endereço que comece com https://, http:// ou mailto:." });
      return;
    }
    const marca = esquema.marks.link.create({ href: endereco });
    const alcance = alcanceDoLink(editor.state);
    let mudanca = editor.state.tr;
    if (alcance) mudanca = mudanca.addMark(alcance.de, alcance.ate, marca);
    else {
      // Sem nada escolhido, o próprio endereço vira o texto do link.
      const { from } = editor.state.selection;
      mudanca = mudanca.replaceSelectionWith(esquema.text(endereco, [marca]), false);
      mudanca = mudanca.setSelection(TextSelection.create(mudanca.doc, from + endereco.length));
    }
    editor.dispatch(mudanca);
    enderecoDoLink.current = "";
    fecharLink();
  }

  function tirarLink() {
    if (parado) return;
    const editor = vista.current;
    const alcance = editor && alcanceDoLink(editor.state);
    if (editor && alcance) {
      editor.dispatch(editor.state.tr.removeMark(alcance.de, alcance.ate, esquema.marks.link));
    }
    enderecoDoLink.current = "";
    fecharLink();
  }

  return (
    <div className="nota-editor">
      <BarraDoEditor
        controle={`${base}-texto`}
        marcados={marcados}
        pedindoLink={pedindoLink}
        parado={parado}
        podeDesfazer={estado !== null && undoDepth(estado) > 0}
        podeRefazer={estado !== null && redoDepth(estado) > 0}
        executar={executar}
      />
      {link && (
        <div className="nota-link" ref={campoDoLink}>
          <Campo
            id={`${base}-link`}
            rotulo="Endereço do link"
            type="url"
            readOnly={parado}
            autoComplete="off"
            value={link.valor}
            erro={link.erro ?? undefined}
            onChange={(evento) => {
              enderecoDoLink.current = evento.currentTarget.value;
              setLink({ valor: enderecoDoLink.current, erro: null });
            }}
            onKeyDown={(evento) => {
              if (evento.key === "Enter") {
                evento.preventDefault();
                aplicarLink();
              } else if (evento.key === "Escape") {
                evento.preventDefault();
                fecharLink();
              }
            }}
          />
          <Botao variante="contorno" disabled={parado} onClick={aplicarLink}>
            Aplicar
          </Botao>
          {marcados.has("link") && (
            <Botao variante="texto" disabled={parado} onClick={tirarLink}>
              Remover link
            </Botao>
          )}
        </div>
      )}
      <div className="nota-folha">
        {children}
        <div ref={lugar} id={`${base}-texto`} className="nota-texto" />
      </div>
    </div>
  );
}
