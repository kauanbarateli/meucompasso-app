/** Os dados pessoais das tabelas de hábitos, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

const recebe = ["hospedagem", "banco"];

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.habits",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      name: "texto",
      icon: "texto",
      started_on: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "Os seus hábitos: o nome, o ícone e o dia em que começaram.",
    para: "Mostrar e organizar os hábitos que você criou.",
    prazo: "Enquanto a conta existir. Arquivar um hábito não o apaga.",
    recebe,
  },
  {
    tabela: "public.habit_goals",
    colunas: {
      owner_id: "identificacao",
      habit_id: "tecnico",
      version: "tecnico",
      effective_from: "tecnico",
      weekly_target: "texto",
    },
    guarda: "Quantas vezes por semana é a meta de cada hábito, e desde quando.",
    para: "Dizer se cada semana foi cumprida, com a meta que valia nela.",
    prazo: "Enquanto a conta existir. Mudar a meta de novo na mesma semana troca o valor dela.",
    recebe,
  },
  {
    tabela: "public.habit_contributions",
    colunas: {
      owner_id: "identificacao",
      reference: "tecnico",
      version: "tecnico",
      habit_id: "tecnico",
      day: "texto",
      source: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
    },
    guarda: "Os dias em que o estudo contou num hábito, e de que sessão veio.",
    para: "Marcar o hábito pelo estudo e tirar a marca quando a sessão é desfeita.",
    prazo: "Enquanto a conta existir, ou até a sessão ser desfeita.",
    recebe,
  },
  {
    tabela: "public.habit_marks",
    colunas: {
      owner_id: "identificacao",
      habit_id: "tecnico",
      version: "tecnico",
      marked_on: "texto",
      origin: "tecnico",
      created_at: "tecnico",
    },
    guarda: "Os dias em que você marcou cada hábito.",
    para: "Montar a semana, o mês e a sequência.",
    prazo: "Até você desmarcar o dia ou excluir a conta.",
    recebe,
  },
  {
    tabela: "public.habit_pauses",
    colunas: {
      owner_id: "identificacao",
      habit_id: "tecnico",
      version: "tecnico",
      reason: "texto",
      starts_on: "tecnico",
      resumes_on: "tecnico",
    },
    guarda: "Os períodos em que um hábito ficou pausado ou arquivado.",
    para: "Não contar como falha o tempo em que o hábito estava parado.",
    prazo: "Enquanto a conta existir.",
    recebe,
  },
];
