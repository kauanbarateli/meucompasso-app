import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

/** A casca entrega a guarda privada; o módulo associa a reserva antes de concluir o envio. */
export interface PortaDeCapaDeProjeto {
  enviar(arquivo: File, aposReservar: (id: string) => Promise<void>): Promise<string>;
  ler(id: string, sinal: AbortSignal): Promise<string>;
}
const Contexto = createContext<PortaDeCapaDeProjeto | null>(null);
export function ProvedorDeCapaDeProjeto({
  porta,
  children,
}: {
  porta: PortaDeCapaDeProjeto;
  children: ReactNode;
}) {
  return <Contexto.Provider value={porta}>{children}</Contexto.Provider>;
}
export const usePortaDaCapa = () => useContext(Contexto);
export function useImagemDoProjeto(id: string | null) {
  const porta = usePortaDaCapa();
  const [imagem, definirImagem] = useState<{ id: string; dados: string } | null>(null);
  useEffect(() => {
    if (!porta || !id) return;
    const controle = new AbortController();
    void porta
      .ler(id, controle.signal)
      .then((dados) => {
        if (!controle.signal.aborted) definirImagem({ id, dados });
      })
      .catch(() => {
        if (!controle.signal.aborted) definirImagem(null);
      });
    return () => controle.abort();
  }, [porta, id]);
  return imagem?.id === id ? imagem.dados : null;
}
