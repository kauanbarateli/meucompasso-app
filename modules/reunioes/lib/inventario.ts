import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.meeting_publications",
    colunas: {
      owner_id: "identificacao",
      id: "identificacao",
      session_id: "identificacao",
      client_id: "identificacao",
      mode: "tecnico",
      notice_version: "tecnico",
      authorized_at: "tecnico",
      version: "tecnico",
      document_id: "identificacao",
      digest: "tecnico",
      device_id: "identificacao",
      take_over: "tecnico",
    },
    guarda:
      "Sessão, publicação, revisão, aplicativo e instalação autorizados, troca de instalação confirmada, versão do aviso e referência à cópia recebida.",
    para: "Conferir quem pode publicar e devolver o estado da publicação.",
    prazo: "Até a exclusão da conta.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.meeting_delivery_keys",
    colunas: {
      owner_id: "identificacao",
      client_id: "identificacao",
      id: "tecnico",
      publication_id: "tecnico",
      version: "tecnico",
      received_at: "tecnico",
    },
    guarda: "O identificador de cada envio, a publicação e a data de recebimento.",
    para: "Reconhecer um reenvio e devolver o mesmo recibo.",
    prazo: "Até a exclusão da conta.",
    recebe: ["hospedagem", "banco"],
  },
];
