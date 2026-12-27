/** A busca na casca: o botão do menu, o atalho do teclado e a janela. */
import { Icone } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { type BuscaDaCasca, JanelaDeBusca } from "./lib/janela.tsx";
import "./lib/busca.css";

export type { BuscaDaCasca, ProcurarNoAparelho } from "./lib/janela.tsx";

/**
 * ⌘K no Mac, Ctrl K nos outros. Só depois de montar: o servidor não sabe qual é o aparelho, e o
 * primeiro desenho tem de ser igual ao dele.
 */
function useAparelhoApple() {
  const [apple, setApple] = useState<boolean | null>(null);
  useEffect(() => setApple(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);
  return apple;
}

export function Busca(props: BuscaDaCasca) {
  const apple = useAparelhoApple();
  const botao = useRef<HTMLButtonElement>(null);
  /** Para onde o foco volta. Com valor, a janela está aberta. */
  const [acionador, setAcionador] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key.toLowerCase() !== "k" || evento.altKey || evento.shiftKey) return;
      if (!(apple ? evento.metaKey : evento.ctrlKey)) return;
      // Quem já usou o atalho fica com ele (no texto da nota, ⌘K é o link).
      if (evento.defaultPrevented || document.querySelector("dialog[open]")) return;
      evento.preventDefault();
      const foco = document.activeElement;
      setAcionador(foco instanceof HTMLElement && foco !== document.body ? foco : botao.current);
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [apple]);

  return (
    <>
      <button
        ref={botao}
        type="button"
        className="busca-botao"
        aria-haspopup="dialog"
        aria-keyshortcuts={apple === null ? undefined : apple ? "Meta+K" : "Control+K"}
        onClick={(evento) => setAcionador(evento.currentTarget)}
      >
        <Icone nome="busca" tamanho={16} />
        <span className="busca-botao-rotulo">Buscar</span>
        {apple !== null && (
          <span className="busca-atalho" aria-hidden="true">
            {apple ? "⌘ K" : "Ctrl K"}
          </span>
        )}
      </button>
      {acionador && (
        <JanelaDeBusca {...props} acionador={acionador} aoFechar={() => setAcionador(null)} />
      )}
    </>
  );
}
