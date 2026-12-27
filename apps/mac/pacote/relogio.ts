/**
 * O relógio das telas é o do serviço, como no navegador: o deste Mac mais a diferença vista na
 * última resposta. Um relógio errado aqui não troca o dia de ninguém.
 */
import type { Relogio } from "@app/base/relogio";
import { type Instante, instante } from "@app/base/tempo";

/**
 * A hora de cada resposta vem sem milissegundos e chega depois de viajar: sempre um pouco
 * atrás. Menos que isto de recuo é esse erro, e não o relógio do computador que mudou.
 */
const RECUO_TOLERADO_MS = 5_000;

export function relogioDoServico(): Relogio & { acertar(doServico: Instante): void } {
  let desvio: number | null = null;
  return {
    agora: () => instante(new Date(Date.now() + (desvio ?? 0)).toISOString()),
    acertar(doServico) {
      const medido = Date.parse(doServico) - Date.now();
      // O identificador da tarefa nasce deste relógio e dá a ordem: ele não recua à toa.
      if (desvio === null || medido > desvio || desvio - medido > RECUO_TOLERADO_MS) {
        desvio = medido;
      }
    },
  };
}
