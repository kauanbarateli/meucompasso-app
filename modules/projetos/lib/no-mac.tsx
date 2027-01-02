import { createContext, useContext, useEffect, useRef } from "react";

type Origem = { tarefa: string } | { nota: string };

/** A janela local não usa URLs do site nem substitui o histórico de um diálogo. */
interface Ligacoes {
  fotos: (id: string) => ReturnType<typeof import("@app/cliente/mac").fotosDoMac>;
  photoChange: { id: string };
  refreshPhoto: (change: { id: string }) => void;
  projeto: string | null;
  abrir: (projeto: string | null, origem?: Origem) => void;
  tarefa: (id: string, pasta?: string) => void;
  nota: (id: string) => void;
  obra?: (id: string) => void;
  retorno?: { rotulo: string; voltar: () => void } | undefined;
  foco?: string | undefined;
}

const Contexto = createContext<Ligacoes | null>(null);
export const ProjetosNoMac = Contexto.Provider;
export const useProjetosNoMac = () => useContext(Contexto);

/** A leitura do vínculo pode terminar depois da do título. Só devolve o foco uma vez. */
export function useRetornoDoProjeto<T extends HTMLElement>(id: string) {
  const para = useProjetosNoMac()?.foco;
  const alvo = useRef<T>(null);
  useEffect(() => {
    if (para === id) alvo.current?.focus();
  }, [para, id]);
  return alvo;
}
