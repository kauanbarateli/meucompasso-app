import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.search_entries",
    colunas: {
      owner_id: "identificacao",
      entity_type: "tecnico",
      entity_id: "tecnico",
      version: "tecnico",
      title_words: "texto",
      words: "texto",
      changed_at: "tecnico",
    },
    guarda:
      "O índice da busca: as palavras dos títulos e textos das suas tarefas, notas, projetos, arquivos, cursos e obras da Biblioteca, sem acento. É uma cópia que se refaz a partir dos originais e não vai no arquivo dos seus dados.",
    para: "Encontrar o que você procura.",
    prazo: "Enquanto o registro e a conta existirem.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.search_recents",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      entity_type: "tecnico",
      entity_id: "tecnico",
      opened_at: "tecnico",
    },
    guarda: "Os dez últimos registros que você abriu pela busca: tipo, identificador e hora.",
    para: "Mostrar os acessados recentemente.",
    prazo: "Enquanto o registro e a conta existirem, no máximo os dez últimos.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.shortcut_choices",
    colunas: {
      owner_id: "identificacao",
      combos: "texto",
      version: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "Os atalhos de teclado que você trocou: o comando e a combinação de teclas.",
    para: "Valer os mesmos atalhos no navegador e no Mac.",
    prazo: "Enquanto a conta existir.",
    recebe: ["hospedagem", "banco"],
  },
];
