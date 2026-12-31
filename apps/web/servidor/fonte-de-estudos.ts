/** A montagem entrega Tarefas a projeção de Estudos, sem mover o registro para outro módulo. */

import { sessoesParaTarefas } from "@app/estudos/servidor";
import type { OrigemDeTarefas } from "@app/tarefas/servidor";

export const origemDeEstudos: OrigemDeTarefas = {
  id: "estudos",
  nome: "Estudos",
  naTransacao: true,
  async listar({ banco, titular, fuso, agora, temCapacidade, doAplicativo }) {
    if (!doAplicativo || (temCapacidade && !temCapacidade("conta.ler"))) return [];
    if (!banco) throw new Error("Estudos lê dentro da transação do pedido.");
    return sessoesParaTarefas({ banco, titular, fuso, agora });
  },
};
