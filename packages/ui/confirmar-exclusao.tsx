"use client";

import { useEffect, useRef } from "react";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "./interface.tsx";

/** A tela prepara os itens; esta peça só confirma a quantidade. */
export function ConfirmarExclusao({
  quantidade,
  nome,
  acionador,
  aoConfirmar,
  aoFechar,
}: {
  quantidade: number;
  nome: string;
  acionador: HTMLElement | null;
  aoConfirmar: () => void;
  aoFechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  return (
    <Dialogo ref={dialogo} aria-label={`Excluir ${nome}`} acionador={acionador} onClose={aoFechar}>
      <DialogoCabecalho>
        <h2>Excluir {nome}?</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>
          Você selecionou {quantidade} {nome}.
        </p>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao
          variante="texto"
          className="dialogo-cancelar"
          onClick={() => dialogo.current?.close()}
        >
          Cancelar
        </Botao>
        <Botao
          variante="perigo"
          onClick={() => {
            dialogo.current?.close();
            aoConfirmar();
          }}
        >
          Excluir {quantidade}
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}
