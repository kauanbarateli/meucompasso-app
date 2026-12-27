/**
 * O editor de uma nota e a barra dele. Lê o documento ao montar e, daí em diante, é ele quem
 * manda no texto: resposta atrasada do serviço não troca o que está escrito nem move o cursor.
 */
import { Botao, Campo } from "@app/ui";
import { baseKeymap } from "prosemirror-commands";
import { history } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import type { Slice } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { type Documento, escreverDocumento, linkPermitido } from "../dominio.ts";
import { ativos, COMANDOS, type Formato, TECLAS } from "./comandos-do-editor.ts";
import {
  esquema,
  limparTexto,
  paraOEditor,
  paraOGuardado,
  pedacoDoHtml,
  pedacoDoTexto,
} from "./esquema.ts";

const BOTOES: readonly { formato: Formato; nome: string; teclas: string; atalho: string }[] = [
  { formato: "titulo", nome: "Título", teclas: "⌥⌘1", atalho: "Meta+Alt+1" },
  { formato: "subtitulo", nome: "Subtítulo", teclas: "⌥⌘2", atalho: "Meta+Alt+2" },
  { formato: "negrito", nome: "Negrito", teclas: "⌘B", atalho: "Meta+B" },
  { formato: "italico", nome: "Itálico", teclas: "⌘I", atalho: "Meta+I" },
  { formato: "lista", nome: "Lista", teclas: "⇧⌘8", atalho: "Meta+Shift+8" },
  { formato: "numerada", nome: "Lista numerada", teclas: "⇧⌘7", atalho: "Meta+Shift+7" },
  { formato: "citacao", nome: "Citação", teclas: "⇧⌘9", atalho: "Meta+Shift+9" },
  { formato: "codigo", nome: "Código", teclas: "⌥⌘C", atalho: "Meta+Alt+C" },
];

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
  documento,
  rotulo,
  descritoPor,
  parado = false,
  enderecoDoLink,
  aoMudar,
}: {
  documento: Documento;
  rotulo: string;
  descritoPor?: string | undefined;
  /** O texto está à vista e não se edita. */
  parado?: boolean;
  enderecoDoLink: RefObject<string>;
  aoMudar: (conteudo: string) => void;
}) {
  const base = useId();
  const lugar = useRef<HTMLDivElement>(null);
  const vista = useRef<EditorView | null>(null);
  const ouvir = useRef(aoMudar);
  ouvir.current = aoMudar;
  const inicial = useRef({ documento, rotulo, descritoPor });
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
      vista.current = null;
      editor.destroy();
    };
  }, []);

  useEffect(() => {
    vista.current?.setProps({ editable: () => !parado });
  }, [parado]);

  const pedindoLink = link !== null;
  useEffect(() => {
    if (pedindoLink) campoDoLink.current?.querySelector("input")?.focus();
  }, [pedindoLink]);

  const marcados = estado ? ativos(estado) : new Set<string>();

  function executar(formato: Formato) {
    const editor = vista.current;
    if (!editor || parado) return;
    COMANDOS[formato](editor.state, editor.dispatch, editor);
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
    if (!editor || !link) return;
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
      <div
        role="toolbar"
        aria-label="Formatação"
        aria-controls={`${base}-texto`}
        className="nota-barra"
      >
        {BOTOES.map(({ formato, nome, teclas, atalho }) => (
          <Botao
            key={formato}
            variante="suave"
            aria-pressed={marcados.has(formato)}
            aria-keyshortcuts={atalho}
            title={`${nome} (${teclas})`}
            // O foco e a seleção ficam no texto.
            onMouseDown={(evento) => evento.preventDefault()}
            onClick={() => executar(formato)}
          >
            {nome}
          </Botao>
        ))}
        <Botao
          variante="suave"
          aria-expanded={pedindoLink}
          aria-pressed={marcados.has("link")}
          aria-keyshortcuts="Meta+K"
          title="Link (⌘K)"
          onMouseDown={(evento) => evento.preventDefault()}
          onClick={() =>
            link ? fecharLink() : setLink({ valor: enderecoDoLink.current, erro: null })
          }
        >
          Link
        </Botao>
      </div>
      {link && (
        <div className="nota-link" ref={campoDoLink}>
          <Campo
            id={`${base}-link`}
            rotulo="Endereço do link"
            type="url"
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
          <Botao variante="contorno" onClick={aplicarLink}>
            Aplicar
          </Botao>
          {marcados.has("link") && (
            <Botao variante="texto" onClick={tirarLink}>
              Remover link
            </Botao>
          )}
        </div>
      )}
      <div ref={lugar} id={`${base}-texto`} className="nota-texto" />
    </div>
  );
}
