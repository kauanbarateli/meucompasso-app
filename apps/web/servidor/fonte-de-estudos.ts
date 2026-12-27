/** A montagem entrega Tarefas a projeção de Estudos, sem mover o registro para outro módulo. */

import { sessoesParaTarefas } from "@app/estudos/servidor";
import type { Contexto } from "@app/servidor/modulo";
import type { OrigemDeTarefas } from "@app/tarefas/servidor";

export function origemDeEstudos(
  ler: <T>(
    conta: Pick<Contexto, "titular" | "fuso" | "agora">,
    consulta: (contexto: Contexto) => Promise<T>,
  ) => Promise<T>,
): OrigemDeTarefas {
  return {
    id: "estudos",
    nome: "Estudos",
    async listar(conta, sinal) {
      if (!conta.doAplicativo || (conta.temCapacidade && !conta.temCapacidade("conta.ler")))
        return [];
      return ler(conta, async (contexto) => {
        const tarefas = await sessoesParaTarefas(contexto);
        sinal.throwIfAborted();
        return tarefas;
      });
    },
  };
}
