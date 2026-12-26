/** Os dados pessoais das tabelas de tarefas, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.tasks",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      title: "texto",
      description: "texto",
      due_on: "texto",
      status: "texto",
      completed_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "As suas tarefas: título, descrição, prazo e se estão concluídas.",
    para: "Mostrar e organizar o que você anotou.",
    prazo: "Até você excluir a tarefa ou a conta.",
    recebe: ["hospedagem", "banco"],
  },
];
