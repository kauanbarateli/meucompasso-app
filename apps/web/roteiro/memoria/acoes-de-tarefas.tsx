import { useCliente } from "@app/cliente/interface";
import {
  type AcaoRegistradaDaTarefa,
  ListaDeTarefas,
  ProvedorDeTarefas,
  TarefasDeHoje,
} from "@app/tarefas/interface";

const acoes: readonly AcaoRegistradaDaTarefa[] = [
  {
    id: "falha",
    Acao: () => {
      throw new Error("Falha de ação sintética");
    },
  },
  {
    id: "primeira",
    Acao: ({ tarefa }) => (
      <button type="button" data-tarefa-recebida={tarefa.id}>
        Primeira ação: {tarefa.title}
      </button>
    ),
  },
  { id: "segunda", Acao: () => <button type="button">Segunda ação</button> },
];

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
      {modo === "lista" ? (
        <ListaDeTarefas acoesExtras={acoes} />
      ) : modo === "vazia" ? (
        <ListaDeTarefas acoesExtras={[]} />
      ) : (
        <ListaDeTarefas />
      )}
    </ProvedorDeTarefas>
  );
}
