import { focoParaRetorno } from "@app/ui";
import { useEffect, useRef, useState } from "react";

/** Tela nova, foco no título dela: quem usa o teclado ou o leitor de tela não volta ao começo. */
export function useFocoNoTitulo(nome: string) {
  const tela = useRef<HTMLElement>(null);
  useEffect(() => {
    const titulo = tela.current?.querySelector("h3");
    if (titulo?.textContent !== nome) return;
    titulo.tabIndex = -1;
    titulo.focus();
  }, [nome]);
  return tela;
}

/** Quem abre por cima devolve o foco ao sair: ele volta para onde estava, se ainda existir. */
export function useDevolverFoco() {
  const [antes] = useState(() =>
    focoParaRetorno(
      document.activeElement,
      document.querySelector<HTMLButtonElement>(".busca-botao"),
    ),
  );
  useEffect(
    () => () => {
      if (antes instanceof HTMLElement && antes.isConnected) antes.focus();
    },
    [antes],
  );
}
