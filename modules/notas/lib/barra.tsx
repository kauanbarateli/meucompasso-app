/** As ações usam a seleção do editor, inclusive quando acionadas pelo teclado. */
import { Botao, Icone } from "@app/ui";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import type { Formato } from "./comandos-do-editor.ts";

export type AcaoDoEditor = Formato | "link" | "desfazer" | "refazer";

const DIRETAS = ["negrito", "italico", "link", "lista", "numerada", "desfazer", "refazer"] as const;
const BLOCOS = ["titulo", "subtitulo", "citacao", "codigo"] as const;
const ROTULOS: Record<AcaoDoEditor, [string, string, string]> = {
  negrito: ["Negrito", "⌘B", "Meta+B Control+B"],
  italico: ["Itálico", "⌘I", "Meta+I Control+I"],
  link: ["Link", "⌘K", "Meta+K Control+K"],
  lista: ["Lista", "⇧⌘8", "Meta+Shift+8 Control+Shift+8"],
  numerada: ["Lista numerada", "⇧⌘7", "Meta+Shift+7 Control+Shift+7"],
  desfazer: ["Desfazer edição", "⌘Z", "Meta+Z Control+Z"],
  refazer: ["Refazer edição", "⇧⌘Z", "Meta+Shift+Z Control+Shift+Z"],
  titulo: ["Título", "⌥⌘1", "Meta+Alt+1 Control+Alt+1"],
  subtitulo: ["Subtítulo", "⌥⌘2", "Meta+Alt+2 Control+Alt+2"],
  citacao: ["Citação", "⇧⌘9", "Meta+Shift+9 Control+Shift+9"],
  codigo: ["Código", "⌥⌘C", "Meta+Alt+C Control+Alt+C"],
};

// Os símbolos tipográficos seguem a mesma grade dos ícones da casca.
const TRACOS = {
  negrito: "M6 4h8a4 4 0 0 1 0 8H6zm0 8h9a4 4 0 0 1 0 8H6z",
  italico: "M10 4h10M4 20h10M15 4 9 20",
  numerada: "M9 6h12M9 12h12M9 18h12M3 4h1v5m-1 0h2M3 15a1.5 1.5 0 1 1 2.5 1L3 19h3",
  desfazer: "M9 5 3 11l6 6M3 11h12a5 5 0 1 1 0 10h-2",
  refazer: "M15 5l6 6-6 6m6-6H9a5 5 0 0 0 0 10h2",
  titulo: "M3 5v14M14 5v14M3 12h11m3 1 2-2v8m-2 0h4",
  subtitulo: "M3 5v14M13 5v14M3 12h10m3 1a2.5 2.5 0 1 1 4 2l-4 4h5",
  citacao: "M3 6h7v6q0 5-6 6l3-6H3zM14 6h7v6q0 5-6 6l3-6h-4z",
  codigo: "m7 6-5 6 5 6M17 6l5 6-5 6M14 4l-4 16",
};

function Simbolo({ acao }: { acao: AcaoDoEditor }) {
  if (acao === "link") return <Icone nome="vinculo" tamanho={18} />;
  if (acao === "lista") return <Icone nome="lista-simples" tamanho={18} />;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="icone icone--tamanho-18"
      fill="none"
      stroke="currentColor"
      strokeWidth="var(--mc-stroke-1-5)"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={TRACOS[acao]} />
    </svg>
  );
}

export function BarraDoEditor({
  controle,
  marcados,
  pedindoLink,
  parado,
  podeDesfazer,
  podeRefazer,
  executar,
}: {
  controle: string;
  marcados: ReadonlySet<string>;
  pedindoLink: boolean;
  parado: boolean;
  podeDesfazer: boolean;
  podeRefazer: boolean;
  executar: (acao: AcaoDoEditor) => void;
}) {
  const id = useId();
  const [abertos, setAbertos] = useState(false);
  const mais = useRef<HTMLButtonElement>(null);

  function teclado(evento: KeyboardEvent<HTMLDivElement>) {
    if (evento.key === "Escape" && abertos) {
      evento.preventDefault();
      evento.stopPropagation();
      setAbertos(false);
      mais.current?.focus();
      return;
    }
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(evento.key))
      return;
    const botoes = Array.from(
      evento.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    ).filter((item) => item.getClientRects().length > 0);
    if (!(evento.target instanceof HTMLButtonElement)) return;
    const atual = botoes.indexOf(evento.target);
    if (atual < 0) return;
    evento.preventDefault();
    const passo = evento.key === "ArrowRight" || evento.key === "ArrowDown" ? 1 : -1;
    const proximo =
      evento.key === "Home"
        ? 0
        : evento.key === "End"
          ? botoes.length - 1
          : (atual + passo + botoes.length) % botoes.length;
    botoes[proximo]?.focus();
  }

  function botao(acao: AcaoDoEditor) {
    const [nome, teclas, atalho] = ROTULOS[acao];
    const historico = acao === "desfazer" || acao === "refazer";
    return (
      <Botao
        key={acao}
        variante="suave"
        aria-label={nome}
        aria-pressed={historico ? undefined : marcados.has(acao)}
        aria-expanded={acao === "link" ? pedindoLink : undefined}
        aria-keyshortcuts={atalho}
        title={`${nome} (${teclas})`}
        disabled={
          parado || (acao === "desfazer" && !podeDesfazer) || (acao === "refazer" && !podeRefazer)
        }
        onMouseDown={(evento) => evento.preventDefault()}
        onClick={() => {
          setAbertos(false);
          executar(acao);
        }}
      >
        <Simbolo acao={acao} />
        <span>{nome}</span>
      </Botao>
    );
  }

  return (
    <div
      role="toolbar"
      aria-label="Formatação"
      aria-controls={controle}
      className="nota-barra"
      onKeyDown={teclado}
      onBlur={(evento) => {
        if (!evento.currentTarget.contains(evento.relatedTarget)) setAbertos(false);
      }}
    >
      {DIRETAS.map(botao)}
      <Botao
        variante="suave"
        ref={mais}
        className="nota-mais-formatos"
        disabled={parado}
        aria-label="Mais formatos"
        title="Mais formatos"
        aria-controls={id}
        aria-expanded={abertos}
        onClick={(evento) => {
          evento.currentTarget.focus();
          setAbertos(!abertos);
        }}
      >
        <Icone nome="acoes" tamanho={18} />
      </Botao>
      <div id={id} className="nota-blocos">
        {BLOCOS.map(botao)}
      </div>
    </div>
  );
}
