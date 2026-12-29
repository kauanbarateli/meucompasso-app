/** Os dados pessoais das tabelas da conta, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "activity_private.useful_activity",
    colunas: { owner_id: "identificacao", day: "tecnico", series: "tecnico" },
    guarda: "Os dias em que sua conta teve uma ação útil e a versão da lista de ações.",
    para: "Contar quantas pessoas usam o serviço sem guardar o conteúdo das ações.",
    prazo: "Até 93 dias. Sai na limpeza diária ou na exclusão da conta.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.accounts",
    colunas: {
      owner_id: "identificacao",
      version: "tecnico",
      timezone: "texto",
      declined_timezones: "texto",
      created_at: "tecnico",
      deletion_requested_at: "tecnico",
      deletion_due_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
      // Só o serviço usa esta correspondência para o diagnóstico. Exportá-la ligaria o UUID à conta.
      diagnostic_ref: "tecnico",
    },
    guarda:
      "O fuso horário que você escolheu, os fusos que você recusou usar, a criação da conta e as datas do pedido de exclusão.",
    para: "Saber que dia é hoje e controlar a espera da exclusão.",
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
      preferred_name: "identificacao",
      photo_id: "identificacao",
      panel_cover_id: "identificacao",
      panel_focus_x: "tecnico",
      panel_focus_y: "tecnico",
      links: "texto",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "O nome de exibição, o nome que você prefere na saudação, as referências à foto e à imagem do Painel, o foco da imagem e os atalhos pessoais.",
    para: "Mostrar seu perfil, a imagem do Painel e os atalhos que você escolheu.",
    prazo: "Enquanto a conta existir.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.account_onboarding",
    colunas: {
      owner_id: "identificacao",
      version: "tecnico",
      current_step: "texto",
      completed_steps: "texto",
      skipped_steps: "texto",
      finished_at: "tecnico",
      resume_seen: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "Em que etapa da configuração inicial você está, o que concluiu ou pulou e se já viu o convite para voltar a ela.",
    para: "Continuar de onde você parou.",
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
