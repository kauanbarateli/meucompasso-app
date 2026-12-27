/** Os dados pessoais das tabelas de Projetos, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

const recebe = ["hospedagem", "banco"];

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.projects",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      name: "texto",
      archived: "tecnico",
      deleted_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "Os seus projetos: o nome, se está arquivado e o dia em que começou.",
    para: "Mostrar os projetos que você criou e quanto falta em cada um.",
    prazo: "Enquanto a conta existir. Excluído, por mais 30 dias, para desfazer.",
    recebe,
  },
  {
    tabela: "public.project_tasks",
    colunas: {
      owner_id: "identificacao",
      task_id: "tecnico",
      project_id: "tecnico",
      version: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "Em que projeto você colocou cada tarefa.",
    para: "Contar o progresso de cada projeto pelas tarefas dele.",
    prazo: "Enquanto a tarefa e a conta existirem.",
    recebe,
  },
];
