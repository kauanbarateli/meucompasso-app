import { flushSync } from "react-dom";

export function movimentoReduzido() {
  return (
    document.documentElement.hasAttribute("data-mc-reduzir-movimento") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

let interromper: (() => void) | undefined;

/** Só o conteúdo participa da foto. Uma segunda escolha pode chegar antes do primeiro quadro. */
export function trocarPagina(clique: number, ir: () => void) {
  interromper?.();
  if (!clique || movimentoReduzido() || !document.startViewTransition || document.hidden) {
    ir();
    return;
  }

  const raiz = document.documentElement;
  raiz.dataset.mcTroca = "";
  let pendente = true;
  function atualizar() {
    if (!pendente) return;
    pendente = false;
    flushSync(ir);
  }
  const troca = document.startViewTransition(atualizar);
  const encerrar = () => {
    if (interromper !== parar) return;
    interromper = undefined;
    delete raiz.dataset.mcTroca;
    document.removeEventListener("keydown", parar, true);
    document.removeEventListener("pointerdown", parar, true);
    window.removeEventListener("popstate", parar);
  };
  function parar() {
    pendente = false;
    troca.skipTransition();
    encerrar();
  }
  interromper = parar;
  document.addEventListener("pointerdown", parar, true);
  document.addEventListener("keydown", parar, true);
  window.addEventListener("popstate", parar);
  void troca.ready.catch(() => {}); // Interromper antes da captura é uma saída normal.
  void troca.finished.then(encerrar, encerrar);
}
