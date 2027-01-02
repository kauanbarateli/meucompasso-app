import { useConsulta } from "@app/cliente/interface";
import type { CoordenadasDoRecorte } from "@app/ui/recorte-de-imagem";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useProjetosNoMac } from "./no-mac.tsx";

/** O app escolhe, recorta, envia e troca a capa do lado nativo (ADR 0097). */
export interface PortaNativaDeCapaDeProjeto {
  semInternet: boolean;
  escolher(): Promise<{ id: string; width: number; height: number; thumbnail: string } | null>;
  descartar(id: string): Promise<void>;
  enviar(
    id: string,
    recorte: CoordenadasDoRecorte,
    projeto: {
      id: string;
      version: number;
      cover_id: string | null;
      pending_cover_id: string | null;
    },
    sinal: AbortSignal,
    avisar: (texto: string) => void,
  ): Promise<void>;
}

/**
 * A casca entrega a guarda privada. No navegador o módulo manda o arquivo e associa a reserva antes
 * de concluir; no app os bytes ficam nativos.
 */
export type PortaDeCapaDeProjeto = { ler(id: string, sinal: AbortSignal): Promise<string> } & (
  | {
      enviar(arquivo: File, aposReservar: (id: string) => Promise<void>): Promise<string>;
      nativa?: never;
    }
  | { nativa: PortaNativaDeCapaDeProjeto; enviar?: never }
);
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

export function useArmazenamentoDaCapa() {
  // Sem armazenamento o envio é recusado, e só o serviço sabe disso: a cópia do Mac não responde
  // por ele. Sem resposta, sem o sinal ou com a releitura em falha, não há botão.
  const local = useProjetosNoMac();
  const capaDoPainel = useConsulta<{ photo_available?: unknown } | null>("capaDoPainel", {
    ligada: !local,
    somenteServico: true,
    mudaComDia: false,
  });
  return !local && !capaDoPainel.erro && capaDoPainel.dados?.photo_available === true;
}
