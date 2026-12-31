"use client";

import { Botao } from "@app/ui";
import { useLayoutEffect, useRef, useState } from "react";

/** A mesma pergunta protege a janela e os formulários de sessão. */
export function PerguntaDeDescarte({
  continuar,
  descartar,
}: {
  continuar: () => void;
  descartar: () => void;
}) {
  return (
    <div className="estudos-descarte">
      <p role="alert">Descartar as alterações?</p>
      <div className="rascunho-acoes">
        <Botao variante="contorno" autoFocus onClick={continuar}>
          Continuar editando
        </Botao>
        <Botao variante="contorno" onClick={descartar}>
          Descartar alterações
        </Botao>
      </div>
    </div>
  );
}

export function useDescarteDeSessao() {
  const [perguntando, setPerguntando] = useState(false);
  const aberta = useRef(false);
  const acao = useRef<(() => void) | null>(null);
  const foco = useRef<HTMLElement | null>(null);
  const voltar = useRef(false);
  useLayoutEffect(() => {
    if (!perguntando && voltar.current) {
      voltar.current = false;
      if (foco.current?.isConnected) foco.current.focus();
    }
  }, [perguntando]);
  function pedir(temRascunho: boolean, aoDescartar: () => void) {
    if (aberta.current) return;
    if (!temRascunho) return aoDescartar();
    aberta.current = true;
    foco.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    acao.current = aoDescartar;
    setPerguntando(true);
  }
  const pergunta = perguntando ? (
    <PerguntaDeDescarte
      continuar={() => {
        voltar.current = true;
        aberta.current = false;
        setPerguntando(false);
      }}
      descartar={() => {
        aberta.current = false;
        setPerguntando(false);
        acao.current?.();
      }}
    />
  ) : null;
  return { perguntar: pedir, perguntando, pergunta };
}
