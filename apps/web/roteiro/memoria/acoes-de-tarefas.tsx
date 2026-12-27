import { useCliente, useHistoricoDoDialogo } from "@app/cliente/interface";
import {
  type AcaoRegistradaDaTarefa,
  ListaDeTarefas,
  ProvedorDeTarefas,
  TarefasDeHoje,
} from "@app/tarefas/interface";
import { Dialogo } from "@app/ui";
import { useEffect, useRef, useState } from "react";

const primeiraAcao: AcaoRegistradaDaTarefa = {
  id: "primeira",
  Acao: ({ tarefa }) => (
    <button type="button" data-tarefa-recebida={tarefa.id}>
      Primeira ação: {tarefa.title}
    </button>
  ),
};

const acoes: readonly AcaoRegistradaDaTarefa[] = [
  {
    id: "falha",
    Acao: () => {
      throw new Error("Falha de ação sintética");
    },
  },
  primeiraAcao,
  { id: "segunda", Acao: () => <button type="button">Segunda ação</button> },
];

function JanelaDaAcao({
  acionador,
  aoFechar,
  aoRemontar,
}: {
  acionador: HTMLButtonElement;
  aoFechar: () => void;
  aoRemontar?: (() => void) | undefined;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const aguardando = useRef(false);
  const [ocupada, setOcupada] = useState(false);
  const [falha, setFalha] = useState(false);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    segurar: () => aguardando.current,
    aoFechar,
  });
  useEffect(() => {
    dialogo.current?.showModal();
    const perderResposta = () => {
      if (!aguardando.current) return;
      aguardando.current = false;
      setOcupada(false);
      setFalha(true);
    };
    window.addEventListener("acao-de-prova-sem-resposta", perderResposta);
    return () => window.removeEventListener("acao-de-prova-sem-resposta", perderResposta);
  }, []);

  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      aria-label="Janela da ação"
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
    >
      <form
        onSubmit={(evento) => {
          evento.preventDefault();
          if (new FormData(evento.currentTarget).get("texto") === "Resposta pendente") {
            aguardando.current = true;
            setFalha(false);
            setOcupada(true);
          } else fechar();
        }}
      >
        <label>
          Texto da ação
          <input name="texto" required disabled={ocupada} />
        </label>
        {falha && <p role="alert">Sem resposta da ação.</p>}
        {aoRemontar && (
          <button type="button" onClick={aoRemontar}>
            Remontar janela
          </button>
        )}
        <button type="button" onClick={fechar} disabled={ocupada}>
          Cancelar ação
        </button>
        <button type="submit" disabled={ocupada}>
          Enviar ação
        </button>
      </form>
    </Dialogo>
  );
}

function AcaoComJanela({ remontavel = false }: { remontavel?: boolean }) {
  const [acionador, setAcionador] = useState<HTMLButtonElement | null>(null);
  const [montagem, setMontagem] = useState(0);
  return (
    <>
      <button type="button" onClick={(evento) => setAcionador(evento.currentTarget)}>
        Abrir ação
      </button>
      {acionador && (
        <JanelaDaAcao
          key={montagem}
          acionador={acionador}
          aoFechar={() => setAcionador(null)}
          aoRemontar={remontavel ? () => setMontagem((anterior) => anterior + 1) : undefined}
        />
      )}
    </>
  );
}

const acoesComJanela = [{ id: "janela", Acao: () => <AcaoComJanela /> }];
const acoesComRemontagem = [{ id: "janela", Acao: () => <AcaoComJanela remontavel /> }];

export function AcoesDeTarefasDeProva({ modo }: { modo: string }) {
  const { navegacao } = useCliente();
  if (modo === "painel") {
    return (
      <ProvedorDeTarefas acoesExtras={acoes}>
        {navegacao.endereco === "/tarefas" ? <ListaDeTarefas /> : <TarefasDeHoje />}
      </ProvedorDeTarefas>
    );
  }
  return (
    <ProvedorDeTarefas>
      {modo === "remontagem" ? (
        <ListaDeTarefas acoesExtras={acoesComRemontagem} />
      ) : modo === "janela" ? (
        <ListaDeTarefas acoesExtras={acoesComJanela} />
      ) : modo === "lista" ? (
        <ListaDeTarefas acoesExtras={acoes} />
      ) : modo === "uma" ? (
        <ListaDeTarefas acoesExtras={[primeiraAcao]} />
      ) : modo === "vazia" ? (
        <ListaDeTarefas acoesExtras={[]} />
      ) : (
        <ListaDeTarefas />
      )}
    </ProvedorDeTarefas>
  );
}
