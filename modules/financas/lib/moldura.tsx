/** A janela de Finanças: título, fechar, corpo e rodapé, com o voltar do navegador. */
import { useJanelaComRascunho } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  PerguntaDeDescarte,
} from "@app/ui";
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
} from "react";
import { useCamposDoRascunho } from "./campos-do-rascunho.ts";
import { Coberto } from "./quantia.tsx";
import { ProtecaoDaJanela } from "./valores.tsx";

export function Moldura({
  titulo,
  tituloCoberto,
  acionador,
  noAr,
  aoFechar,
  aoEnviar,
  rodape,
  coberto = false,
  ignorarRascunho,
  children,
}: {
  titulo: string;
  tituloCoberto?: string;
  acionador: HTMLElement;
  noAr: RefObject<boolean>;
  aoFechar: () => void;
  aoEnviar: () => void;
  rodape: (fechar: () => void, salvo: () => void) => ReactNode;
  coberto?: boolean;
  ignorarRascunho?: () => boolean;
  children: ReactNode;
}) {
  const { hide, protection: protecaoDosValores } = useContext(ProtecaoDaJanela);
  const cobrir = coberto || Boolean(protecaoDosValores);
  const nome = useId();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const campos = useCamposDoRascunho(formulario, titulo);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const protecao = useJanelaComRascunho({
    dialogoRef,
    mudou: () => !ignorarRascunho?.() && campos.mudou(),
    ocupado: () => noAr.current,
    aoFechar,
  });
  const { fechar, finalizar, salvo, perguntando, continuarRef, continuar, descartar } = protecao;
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
        ref={formulario}
        onChangeCapture={campos.registrar}
        onInputCapture={campos.registrar}
        noValidate
        onSubmit={(evento: FormEvent) => {
          evento.preventDefault();
          if (!cobrir) aoEnviar();
        }}
      >
        <DialogoCabecalho>
          <h2 id={nome}>{cobrir ? (tituloCoberto ?? titulo) : titulo}</h2>
          {!perguntando && hide}
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        {perguntando && (
          <DialogoCorpo>
            <PerguntaDeDescarte
              continuarRef={continuarRef}
              continuar={continuar}
              descartar={descartar}
            />
          </DialogoCorpo>
        )}
        <DialogoCorpo hidden={perguntando}>{cobrir ? <Coberto /> : children}</DialogoCorpo>
        <DialogoRodape hidden={perguntando}>
          {cobrir ? (
            <>
              <Botao variante="texto" onClick={fechar}>
                Cancelar
              </Botao>
              {protecaoDosValores}
            </>
          ) : (
            rodape(fechar, salvo)
          )}
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}
