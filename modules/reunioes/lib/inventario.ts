import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.meeting_publications",
    colunas: {
      owner_id: "identificacao",
      id: "identificacao",
      session_id: "identificacao",
      client_id: "identificacao",
      notice_version: "tecnico",
      authorized_at: "tecnico",
      version: "tecnico",
      document_id: "identificacao",
      digest: "tecnico",
    },
    guarda:
      "Sessão, publicação, aplicativo autorizado, versão do aviso e referência à cópia recebida.",
    para: "Conferir quem pode publicar e devolver o estado da publicação.",
    prazo: "Até a exclusão da conta.",
    recebe: ["hospedagem", "banco"],
  },
];
