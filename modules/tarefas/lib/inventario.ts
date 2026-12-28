/** Os dados pessoais das tabelas de tarefas, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.tasks",
    colunas: {
      position: "tecnico",
      color: "texto",
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      title: "texto",
      description: "texto",
      due_on: "texto",
      due_time: "texto",
      status: "texto",
      completed_at: "tecnico",
      deleted_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "As suas tarefas: título, descrição, dia e hora do prazo, situação e quando foram concluídas.",
    para: "Mostrar e organizar o que você anotou.",
    prazo:
      "Enquanto a conta existir. Você pode restaurar uma tarefa até o 30º dia após a exclusão. A limpeza diária apaga a tarefa em até 33 dias após a exclusão.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.task_positions",
    colunas: {
      owner_id: "identificacao",
      task_id: "tecnico",
      version: "tecnico",
      position: "tecnico",
    },
    guarda: "A ordem em que você organiza suas tarefas no quadro.",
    para: "Mostrar os cartões na ordem que você escolheu.",
    prazo: "Até a tarefa ser apagada de vez ou a conta ser excluída.",
    recebe: ["hospedagem", "banco"],
  },
];
