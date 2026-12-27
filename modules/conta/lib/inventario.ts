/** Os dados pessoais das tabelas da conta, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.accounts",
    colunas: {
      owner_id: "identificacao",
      version: "tecnico",
      timezone: "texto",
      declined_timezones: "texto",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
      // Só o serviço usa esta correspondência para o diagnóstico. Exportá-la ligaria o UUID à conta.
      diagnostic_ref: "tecnico",
    },
    guarda:
      "O fuso horário que você escolheu, os fusos que você recusou usar e o dia em que a conta foi criada.",
    para: "Saber que dia é hoje para você.",
    prazo: "Enquanto a conta existir.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.appearance",
    colunas: {
      owner_id: "identificacao",
      theme: "texto",
      transparency: "texto",
      reduce_motion: "texto",
      version: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "As escolhas de tema, transparência e movimento.",
    para: "Aplicar a aparência escolhida nos aparelhos.",
    prazo: "Enquanto a conta existir.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.account_profiles",
    colunas: {
      owner_id: "identificacao",
      version: "tecnico",
      display_name: "identificacao",
      photo_id: "identificacao",
      links: "texto",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "O nome de exibição, a referência à foto e os atalhos pessoais.",
    para: "Mostrar seu perfil e os atalhos que você escolheu.",
    prazo: "Enquanto a conta existir.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.policy_acceptances",
    colunas: {
      owner_id: "identificacao",
      document: "tecnico",
      text_version: "tecnico",
      version: "tecnico",
      accepted_at: "tecnico",
    },
    guarda: "Que versão de cada texto você aceitou, e quando.",
    para: "Provar o que foi aceito e pedir de novo quando o texto mudar.",
    prazo: "Enquanto a conta existir.",
    recebe: ["hospedagem", "banco"],
  },
];
