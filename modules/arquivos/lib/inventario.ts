export const inventario = [
  {
    tabela: "public.gmail_drafts",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      content: "texto",
      version: "tecnico",
      changed_at: "tecnico",
      channel: "tecnico",
    },
    guarda: "Seus rascunhos de mensagens, incluindo destinatários, texto e referências de anexos.",
    para: "Permitir retomar e conferir uma mensagem antes de enviar.",
    prazo: "Até você apagar o rascunho ou excluir a conta.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.drive_entries",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      parent_id: "tecnico",
      object_id: "tecnico",
      name: "texto",
      origin: "tecnico",
      version: "tecnico",
      modified_at: "tecnico",
      channel: "tecnico",
      trash_id: "tecnico",
      deleted_at: "tecnico",
    },
    guarda:
      "Os nomes dos seus arquivos e pastas, a organização no Drive e as datas de alteração e exclusão.",
    para: "Organizar seus arquivos e permitir que você recupere itens da lixeira.",
    prazo:
      "Enquanto o item ficar no Drive. Na lixeira, a limpeza pode começar após trinta dias ou quando você a esvazia.",
    recebe: ["hospedagem", "banco"],
  },
] as const;
