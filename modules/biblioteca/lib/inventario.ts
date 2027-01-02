import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

// A sessão tem prazo próprio, mas faz parte da linha da obra (ADR 0147).
type TabelaDaBiblioteca = DeclaracaoDeTabela & {
  leituraEmAndamento?: { nome: string; paraQue: string; prazo: string };
};

export const inventario: readonly TabelaDaBiblioteca[] = [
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
      release_year: "texto",
      season_episodes: "texto",
      duration_minutes: "texto",
      status: "texto",
      status_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
      deleted_at: "tecnico",
      cover_id: "texto",
      photo_id: "identificacao",
      pending_photo_id: "identificacao",
      reading_session: "texto",
    },
    leituraEmAndamento: {
      nome: "A leitura em andamento: o livro, a hora em que começou ou parou e o tempo contado.",
      paraQue: "contar o tempo enquanto você lê, mesmo com o app fechado.",
      prazo: "até você terminar ou descartar a leitura, excluir o livro ou excluir a conta.",
    },
    guarda:
      "Os livros, filmes e séries que você cadastrou: título, autor, edição, ano, total de páginas, duração, episódios por temporada, situação e a capa que você escolheu.",
    para: "Organizar a Biblioteca e mostrar onde você parou.",
    prazo:
      "Até você excluir a conta ou a obra. Quando você exclui uma obra, ela sai do banco na limpeza diária em até 93 dias.",
    recebe: ["hospedagem", "banco", "open-library"],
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
      season: "texto",
      episode: "texto",
      film_minute: "texto",
      read_on: "texto",
      entry_order: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
      deleted_at: "tecnico",
    },
    guarda:
      "A página, o episódio ou o minuto em que você parou, os minutos lidos e o dia que ficou no histórico.",
    para: "Retomar a obra e mostrar a posição, o tempo e o ritmo de leitura.",
    prazo:
      "Até você excluir a conta ou o registro. Quando você exclui um registro, ele sai do banco na limpeza diária em até 93 dias.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.work_notes",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      work_id: "tecnico",
      note_id: "tecnico",
      chapter: "texto",
      page: "texto",
      season: "texto",
      episode: "texto",
      removed_at: "tecnico",
      removed_with_work: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "As notas que você ligou a livros, filmes e séries, com o capítulo, a página, a temporada ou o episódio.",
    para: "Mostrar a nota junto da obra e a obra junto da nota.",
    prazo:
      "Até você excluir a conta ou a obra. Desligada, a ligação sai na limpeza diária em até 93 dias; a nota não é apagada.",
    recebe: ["hospedagem", "banco"],
  },
];
