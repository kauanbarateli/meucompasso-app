/** Os dados pessoais das tabelas de finanças, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

const recebe = ["hospedagem", "banco"];

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.bills",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      name: "texto",
      amount_cents: "texto",
      due_on: "texto",
      alert_time: "texto",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
      deleted_at: "tecnico",
    },
    guarda: "As suas contas a pagar: o nome, o valor, o vencimento e a hora do aviso.",
    para: "Mostrar o que falta pagar e avisar na hora que você escolheu.",
    prazo:
      "Enquanto a conta existir. Você pode restaurar uma conta a pagar até o 30º dia após a exclusão. A limpeza diária apaga a conta a pagar em até 33 dias após a exclusão.",
    recebe,
  },
  {
    tabela: "public.bill_payments",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      bill_id: "tecnico",
      amount_cents: "texto",
      paid_on: "texto",
      created_at: "tecnico",
      undone_at: "tecnico",
    },
    guarda: "Os pagamentos que você registrou, com o valor e o dia, e os que desfez.",
    para: "Lembrar o que já foi pago. O registro é manual, e nenhum dinheiro é movido.",
    prazo: "Enquanto a conta a pagar existir.",
    recebe,
  },
];
