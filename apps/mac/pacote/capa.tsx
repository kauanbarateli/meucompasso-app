import type { CanalDaPonte } from "@app/cliente/mac";
import { ProvedorDeCapaDoPainel } from "@app/conta/interface";
import { type ReactNode, useMemo } from "react";
import { lerCapaDaCopia } from "./dados-do-painel.ts";

/** Por enquanto, o Mac apenas lê a miniatura; a escolha usa a futura peça nativa comum. */
export function CapaDoMac({
  canal,
  conta,
  children,
}: {
  canal: CanalDaPonte;
  conta: string;
  children: ReactNode;
}) {
  const porta = useMemo(
    () => ({
      async ler(id: string, sinal: AbortSignal) {
        const capa = await lerCapaDaCopia(canal, conta);
        if (sinal.aborted || capa.resposta.cover.image_id !== id)
          throw new Error("Miniatura indisponível.");
        return capa.imagem;
      },
    }),
    [canal, conta],
  );
  return <ProvedorDeCapaDoPainel porta={porta}>{children}</ProvedorDeCapaDoPainel>;
}
