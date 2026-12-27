import { type FocusEvent, useEffect, useLayoutEffect, useRef } from "react";

/** A pergunta é da página: Escape não deve fechá-la nem sair do Cofre. */
export function useFocoDaPergunta(aberta: boolean) {
  const campo = useRef<HTMLElement | null>(null);
  const regiao = useRef<HTMLElement | null>(null);
  const restaurar = useRef(false);
  function aoFocar(evento: FocusEvent<HTMLElement>) {
    regiao.current = evento.currentTarget;
    const alvo = evento.target;
    if (alvo instanceof HTMLElement && alvo.matches("input, textarea, select"))
      campo.current = alvo;
  }
  function continuar(fechar: () => void) {
    restaurar.current = true;
    fechar();
  }
  useLayoutEffect(() => {
    if (aberta || !restaurar.current) return;
    restaurar.current = false;
    if (campo.current?.isConnected && !campo.current.matches(":disabled")) campo.current.focus();
    else
      regiao.current
        ?.querySelector<HTMLElement>(
          "input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled)",
        )
        ?.focus();
  }, [aberta]);
  useEffect(() => {
    if (!aberta) return;
    function segurar(evento: KeyboardEvent) {
      if (evento.key !== "Escape") return;
      evento.preventDefault();
      evento.stopImmediatePropagation();
    }
    window.addEventListener("keydown", segurar, true);
    return () => window.removeEventListener("keydown", segurar, true);
  }, [aberta]);
  return { aoFocar, continuar };
}
