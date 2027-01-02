import { Botao, Dialogo, DialogoCorpo, DialogoRodape } from "@app/ui";
import { useLayoutEffect, useRef } from "react";
import { AvisoDaCopia } from "./aviso-da-copia.tsx";
import type { SituacaoDaCopia } from "./dados-do-painel.ts";

/** Abre por cima do formulário, que fica como estava. */
export function SalvarImpedido({
  motivo,
  semConfirmacao = false,
  estado,
  fechar,
}: {
  motivo: string;
  semConfirmacao?: boolean;
  estado: SituacaoDaCopia;
  fechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={dialogo}
      aria-label={semConfirmacao ? "Sem confirmação" : "Não foi salvo"}
      onClose={fechar}
    >
      <DialogoCorpo>
        <p>{motivo}</p>
        <AvisoDaCopia estado={estado} />
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="contorno" onClick={() => dialogo.current?.close()}>
          Voltar ao texto
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}
