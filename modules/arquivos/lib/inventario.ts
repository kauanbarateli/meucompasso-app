export const inventario = [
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
