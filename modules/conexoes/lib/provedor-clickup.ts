/** O ClickUp de verdade: cada pessoa conecta com a chave pessoal dela. */
import { lerContaClickUp, type TransporteClickUp } from "@app/conectores/clickup/tarefas";
import type { Permissao } from "../dominio.ts";
import type { Provedor } from "./provedor.ts";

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

export function provedorDoClickUp(transportar: TransporteClickUp): Provedor {
  const semAutorizacao = async () => {
    throw new Error("O ClickUp se conecta pela chave.");
  };
  return {
    servico: "clickup",
    nome: "ClickUp",
    descricao: "Tarefas atribuídas a mim",
    icone: "plug",
    permissoes: PERMISSOES_DO_CLICKUP,
    semAutorizacao: true,
    porChave: {
      formato: FORMATO_DA_CHAVE_DO_CLICKUP,
      async conferir(chave, sinal) {
        const conta = await lerContaClickUp({ acesso: chave, sinal, transportar });
        if (conta.situacao === "revogada") return { situacao: "recusada" };
        if (conta.situacao === "proibida") return { situacao: "proibida" };
        if (conta.situacao === "limite") return { situacao: "limite" };
        return { situacao: "valida", identidade: conta.dados };
      },
    },
    autorizador: {
      enderecoDeAutorizacao() {
        throw new Error("O ClickUp se conecta pela chave.");
      },
      trocar: semAutorizacao,
      // A chave não vence nem se renova.
      renovar: async () => ({ situacao: "precisa_reconectar", motivo: "recusada" }),
      // Não há revogação no ClickUp: apagar aqui é tudo o que se faz.
      revogar: async () => {},
    },
  };
}
