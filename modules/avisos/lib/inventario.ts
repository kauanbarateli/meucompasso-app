/** Os dados pessoais das tabelas de avisos, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

const recebe = ["hospedagem", "banco"];

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.notices",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      item_type: "tecnico",
      item_id: "tecnico",
      mark: "texto",
      due_at: "texto",
      snoozed_until: "texto",
      rang_at: "tecnico",
      seen_at: "tecnico",
      canceled: "tecnico",
      email_pending: "tecnico",
      email_requested: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "Os seus avisos: quando cada um toca, quando tocou e se você viu. No de compromisso, a hora em que ele começa.",
    para: "Avisar na hora que você pediu e mostrar o que já passou.",
    prazo:
      "Saem na limpeza diária, em até 93 dias depois da hora do aviso, ou na exclusão da conta.",
    recebe,
  },
  {
    tabela: "public.notice_choices",
    colunas: {
      owner_id: "identificacao",
      item_id: "tecnico",
      version: "tecnico",
      item_type: "tecnico",
      lead: "texto",
      hour: "texto",
      chosen_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "O aviso que você pediu para cada item: quanto tempo antes e a que horas.",
    para: "Recalcular o aviso quando o prazo ou o fuso mudam.",
    prazo: "Enquanto a conta existir.",
    recebe,
  },
  {
    tabela: "public.notice_types",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      item_type: "tecnico",
      enabled: "texto",
      email_enabled: "texto",
      lead: "texto",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "Que tipos de aviso você ligou ou desligou, a escolha de receber também por e-mail, quando há envio, e com que antecedência avisar dos compromissos.",
    para: "Não avisar do que você desligou.",
    prazo: "Enquanto a conta existir.",
    recebe,
  },
];
