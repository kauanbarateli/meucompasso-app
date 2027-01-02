import { createContext, type RefObject, useContext, useLayoutEffect } from "react";

interface AgendaNaJanela {
  abrirTarefa: (id: string, acionador: HTMLElement) => void;
  impedirSaida: RefObject<(() => boolean) | null>;
}

export const AgendaLocal = createContext<AgendaNaJanela | null>(null);
export const useAgendaLocal = () => useContext(AgendaLocal);

// O pedido de saída do Mac não passa pelo histórico dos diálogos.
export function useSaidaDaAgenda(impedir: () => boolean) {
  const registro = useAgendaLocal()?.impedirSaida;
  useLayoutEffect(() => {
    if (!registro) return;
    registro.current = impedir;
    return () => {
      if (registro.current === impedir) registro.current = null;
    };
  }, [registro, impedir]);
}
