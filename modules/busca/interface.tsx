"use client";

/** A busca na casca: o botão do menu, o atalho do teclado e a janela. */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import { Icone } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { type BuscaDaCasca, JanelaDeBusca } from "./lib/janela.tsx";
import {
  useAparelhoApple,
  useAtalhosValendo,
  useDisparoDosAtalhos,
  useMenuDeComandos,
  useTrocasDeAtalho,
} from "./lib/usar-atalhos.ts";
import "./lib/busca.css";

export { AjustesDeAtalhos } from "./lib/ajustes.tsx";
export type { BuscaDaCasca, ProcurarNoAparelho } from "./lib/janela.tsx";
export type { ItemDoMenu } from "./lib/usar-atalhos.ts";

const SEM_COMANDOS: readonly ComandoDeTeclado[] = [];

export function Busca({ comandos = SEM_COMANDOS, ...props }: BuscaDaCasca) {
  const { escolhas } = useTrocasDeAtalho();
  const atalhos = useAtalhosValendo(comandos, escolhas);
  useDisparoDosAtalhos(comandos, atalhos);
  useMenuDeComandos(comandos, atalhos, props.publicarNoMenu);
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
        <JanelaDeBusca
          {...props}
          comandos={comandos}
          atalhos={atalhos}
          apple={apple === true}
          acionador={acionador}
          aoFechar={() => setAcionador(null)}
        />
      )}
    </>
  );
}
