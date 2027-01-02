/** O que se sabe do ClickUp sem falar com ele. O serviço e o app local leem daqui. */
import type { Permissao } from "../dominio.ts";

/** A chave pessoal do ClickUp. Fora deste formato ela nem chega a um cabeçalho. */
export const FORMATO_DA_CHAVE_DO_CLICKUP = /^pk_[A-Za-z0-9_]{8,200}$/;

export const PERMISSOES_DO_CLICKUP: readonly Permissao[] = [
  {
    id: "consultar_tarefas",
    nome: "Consultar tarefas atribuídas a mim",
    escopos: ["tarefas.ler"],
    acesso: "consultar",
  },
  {
    id: "alterar_tarefas",
    nome: "Alterar tarefas, com a sua confirmação",
    escopos: ["tarefas.escrever"],
    acesso: "confirmar",
  },
];

export const APRESENTACAO_DO_CLICKUP = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Tarefas atribuídas a mim",
  icone: "plug",
} as const;
