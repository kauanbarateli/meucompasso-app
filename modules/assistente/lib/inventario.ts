import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario = [
  {
    tabela: "public.ai_permissions",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      source_module: "texto",
      connection_id: "identificacao",
      connection_generation: "tecnico",
      policy: "tecnico",
      enabled: "texto",
      version: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "As fontes que você autorizou para inteligência artificial e quando mudou a escolha.",
    para: "Usar só as fontes e as condições que você aceitou.",
    prazo: "Até a conta ser excluída.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.ai_usage",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      month: "tecnico",
      requested_at: "tecnico",
      dispatched_at: "tecnico",
      sources: "identificacao",
      tokens: "tecnico",
      reserved_cents: "tecnico",
      cost_cents: "tecnico",
    },
    guarda: "A data, as fontes, a quantidade e o custo do uso da inteligência artificial.",
    para: "Conferir o uso de cada fonte e respeitar o teto mensal.",
    prazo: "Até a conta ser excluída.",
    recebe: ["hospedagem", "banco"],
  },
] satisfies readonly DeclaracaoDeTabela[];
