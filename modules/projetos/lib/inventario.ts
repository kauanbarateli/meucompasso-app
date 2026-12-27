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
      cover_id: "identificacao",
      pending_cover_id: "identificacao",
      deleted_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "Os seus projetos: nome, situação, início e referências à capa e ao envio pendente.",
    para: "Mostrar os projetos que você criou e quanto falta em cada um.",
    prazo:
      "Enquanto a conta existir. Você pode desfazer a exclusão até o 30º dia. A limpeza diária apaga o projeto em até 33 dias.",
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
  {
    tabela: "public.project_links",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      project_id: "tecnico",
      kind: "tecnico",
      target_id: "tecnico",
      removed_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "Que cursos, cadernos, notas, compromissos, arquivos, livros, séries, filmes e reuniões você ligou a cada projeto.",
    para: "Reunir no projeto o que tem a ver com ele e levar você ao original.",
    prazo:
      "Enquanto o projeto e a conta existirem. Você pode desfazer a desvinculação até o 30º dia. A limpeza diária apaga o vínculo em até 33 dias.",
    recebe,
  },
];
