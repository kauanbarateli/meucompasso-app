import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.works",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      kind: "tecnico",
      title: "texto",
      author: "texto",
      edition: "texto",
      page_count: "texto",
      page_limit: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "Os livros que você cadastrou: título, autor, edição e total de páginas.",
    para: "Organizar a Biblioteca e mostrar a sua leitura atual.",
    prazo: "Até você excluir a conta.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.progress_entries",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      work_id: "tecnico",
      work_kind: "tecnico",
      page_limit: "tecnico",
      page: "texto",
      minutes: "texto",
      read_on: "texto",
      entry_order: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
      deleted_at: "tecnico",
    },
    guarda: "A página em que você parou, os minutos lidos e o dia que ficou no histórico.",
    para: "Retomar o livro e mostrar a posição, o tempo e o ritmo de leitura.",
    prazo:
      "Até você excluir a conta ou o registro. Quando você exclui um registro, ele sai do banco na limpeza diária em até 93 dias.",
    recebe: ["hospedagem", "banco"],
  },
];
