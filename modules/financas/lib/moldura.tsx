/** A janela de Finanças: título, fechar, corpo e rodapé, com o voltar do navegador. */
import { useHistoricoDoDialogo } from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape, Icone } from "@app/ui";
import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef } from "react";

export function Moldura({
  titulo,
  acionador,
  noAr,
  aoFechar,
  aoEnviar,
  rodape,
  children,
}: {
  titulo: string;
  acionador: HTMLElement;
  noAr: RefObject<boolean>;
  aoFechar: () => void;
  aoEnviar: () => void;
  rodape: (fechar: () => void) => ReactNode;
  children: ReactNode;
}) {
  const nome = useId();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar,
  });
  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={nome}
      className="financas-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form
        noValidate
        onSubmit={(evento: FormEvent) => {
          evento.preventDefault();
          aoEnviar();
        }}
      >
        <DialogoCabecalho>
          <h2 id={nome}>{titulo}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        <DialogoCorpo>{children}</DialogoCorpo>
        <DialogoRodape>{rodape(fechar)}</DialogoRodape>
      </form>
    </Dialogo>
  );
}
