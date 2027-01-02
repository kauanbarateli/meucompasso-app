import { criarOperacao, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "@app/ui";
import { type RefObject, useEffect, useRef, useState } from "react";

export function ConfirmarEsvaziamento({
  quantidade,
  acionador,
  retorno,
  aoEsvaziar,
  aoFechar,
}: {
  quantidade: number;
  acionador: HTMLElement;
  retorno: RefObject<HTMLElement | null>;
  aoEsvaziar: () => void;
  aoFechar: () => void;
}) {
  const cliente = useCliente();
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  const pedido = useRef<Operacao | null>(null);
  const emCurso = useRef(false);
  const [ocupado, ocupar] = useState(false);
  const [erro, avisar] = useState(false);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);

  async function confirmar() {
    if (emCurso.current || !dialogo.current?.open) return;
    emCurso.current = true;
    ocupar(true);
    avisar(false);
    try {
      pedido.current ??= criarOperacao(
        {
          command: "esvaziarTarefasExcluidas",
          entity_id: cliente.dados.conta,
          observed_version: null,
          changes: {},
        },
        cliente,
      );
      const recibo = await cliente.dados.enviar(pedido.current);
      pedido.current = null;
      if (recibo.result !== "applied") {
        avisar(true);
        return;
      }
      dialogo.current?.close();
      // Ao confirmar, o botão que abriu a janela deixa de existir junto com a lista.
      retorno.current?.focus();
      aoEsvaziar();
    } catch {
      avisar(true);
    } finally {
      emCurso.current = false;
      ocupar(false);
    }
  }

  return (
    <Dialogo
      ref={dialogo}
      aria-labelledby="esvaziar-titulo"
      aria-describedby="esvaziar-efeito"
      acionador={acionador}
      focoInicialRef={cancelar}
      focoAlternativoRef={retorno}
      onClose={aoFechar}
      onCancel={(evento) => {
        if (emCurso.current) evento.preventDefault();
      }}
    >
      <DialogoCabecalho>
        <h2 id="esvaziar-titulo">Esvaziar Excluídas?</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p id="esvaziar-efeito">
          {quantidade === 1
            ? "A tarefa será apagada de vez."
            : `As ${quantidade} tarefas serão apagadas de vez.`}{" "}
          Isso não tem volta.
        </p>
        {erro && <p role="alert">Não foi possível confirmar a exclusão. Tente de novo.</p>}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao
          ref={cancelar}
          variante="texto"
          className="dialogo-cancelar"
          aria-disabled={ocupado}
          onClick={() => dialogo.current?.close()}
        >
          Cancelar
        </Botao>
        <Botao variante="perigo" carregando={ocupado} onClick={confirmar}>
          {erro ? "Tentar esvaziar de novo" : "Esvaziar"}
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}
