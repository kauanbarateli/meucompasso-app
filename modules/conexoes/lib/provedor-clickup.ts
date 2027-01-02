/** O ClickUp de verdade: cada pessoa conecta com a chave pessoal dela. */
import { lerContaClickUp, type TransporteClickUp } from "@app/conectores/clickup/tarefas";
import {
  APRESENTACAO_DO_CLICKUP,
  FORMATO_DA_CHAVE_DO_CLICKUP,
  PERMISSOES_DO_CLICKUP,
} from "./clickup-dados.ts";
import type { Provedor } from "./provedor.ts";

export { FORMATO_DA_CHAVE_DO_CLICKUP, PERMISSOES_DO_CLICKUP };

export function provedorDoClickUp(transportar: TransporteClickUp): Provedor {
  const semAutorizacao = async () => {
    throw new Error("O ClickUp se conecta pela chave.");
  };
  return {
    ...APRESENTACAO_DO_CLICKUP,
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
