import { type FocusEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** A pergunta é da página: Escape não deve fechá-la nem sair do Cofre. */
export function useFocoDaPergunta(
  aberta: boolean,
  observar?: (temCampo: boolean) => void,
  ocupado = false,
) {
  const campoId = useRef<string | null>(null);
  const regiao = useRef<HTMLDivElement>(null);
  const restaurar = useRef(false);
  const [pedidoDeFoco, pedirFoco] = useState(0);
  function aoFocar(evento: FocusEvent<HTMLElement>) {
    const alvo = evento.target;
    if (alvo instanceof HTMLElement && alvo.id && alvo.matches("input, textarea, select")) {
      campoId.current = alvo.id;
      observar?.(true);
    }
  }
  function continuar(fechar: () => void, alvo?: string) {
    if (alvo) campoId.current = alvo;
    restaurar.current = true;
    fechar();
  }
  useLayoutEffect(() => {
    void pedidoDeFoco;
    if (aberta || ocupado || !restaurar.current) return;
    restaurar.current = false;
    const campo = campoId.current ? document.getElementById(campoId.current) : null;
    const naRegiao = campo && regiao.current?.contains(campo) && !campo.matches(":disabled");
    const renovacao = regiao.current?.querySelector<HTMLElement>(
      "#cofre-senha-renovar:not(:disabled)",
    );
    const envio = regiao.current?.querySelector<HTMLElement>("#cofre-guardar:not(:disabled)");
    const alternativa = regiao.current?.querySelector<HTMLElement>(
      "input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled)",
    );
    (naRegiao ? campo : (renovacao ?? envio ?? alternativa))?.focus();
  }, [aberta, ocupado, pedidoDeFoco]);
  function voltarAoCampo() {
    restaurar.current = true;
    pedirFoco((anterior) => anterior + 1);
  }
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
  const limpar = useCallback(() => {
    campoId.current = null;
    restaurar.current = false;
    observar?.(false);
  }, [observar]);
  useEffect(() => () => limpar(), [limpar]);
  return { aoFocar, continuar, limpar, regiao, voltarAoCampo };
}
