import { useEffect, useRef, useState } from "react";

/** A última coisa que a pessoa usou foi o teclado? Ao abrir o app, ainda não usou nada. */
let peloTeclado = false;
const anotar = (valor: boolean) => () => {
  peloTeclado = valor;
};
globalThis.addEventListener?.("keydown", anotar(true), true);
globalThis.addEventListener?.("pointerdown", anotar(false), true);

/**
 * O foco vai ao título para o leitor de tela e para o Tab partir dali. O contorno é de quem anda
 * pelo teclado: sem ele, o título cercado parece erro.
 */
export function focarTitulo(titulo: HTMLElement) {
  titulo.tabIndex = -1;
  titulo.toggleAttribute("data-foco-quieto", !peloTeclado);
  titulo.focus();
}

/** Tela nova, foco no título dela: quem usa o teclado ou o leitor de tela não volta ao começo. */
export function useFocoNoTitulo(nome: string) {
  const tela = useRef<HTMLElement>(null);
  useEffect(() => {
    const titulo = tela.current?.querySelector("h3");
    if (titulo?.textContent !== nome) return;
    focarTitulo(titulo);
  }, [nome]);
  return tela;
}

/** Quem abre por cima devolve o foco ao sair: ele volta para onde estava, se ainda existir. */
export function useDevolverFoco() {
  const [antes] = useState(() => {
    const atual = document.activeElement;
    return atual instanceof HTMLElement ? new WeakRef(atual) : null;
  });
  useEffect(
    () => () => {
      const anterior = antes?.deref();
      if (anterior?.isConnected) anterior.focus();
    },
    [antes],
  );
}
