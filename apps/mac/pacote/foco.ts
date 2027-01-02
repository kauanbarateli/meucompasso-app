import { focarTitulo } from "@app/ui";
import { useEffect, useRef, useState } from "react";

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
