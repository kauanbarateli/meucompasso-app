/** O provedor de envio de faz de conta: uma caixa em memória com roteiro de falhas. */
import type { Envio, MensagemDeEmail, ProvedorDeEmail } from "./email.ts";

/** O que o próximo pedido faz. Sem roteiro, aceita. */
export type ComportamentoDoEnvio =
  | "aceita"
  | "fora_do_ar"
  | "endereco_inexistente"
  /** Aceita e entrega, e a resposta não chega. */
  | "resposta_perdida"
  | { limite: number }
  /** Provedor lento: entrega e responde quando a promessa resolver. */
  | { esperar: Promise<unknown> };

export interface Entrega {
  mensagem: MensagemDeEmail;
  envio: Envio;
}

export function simularProvedorDeEmail({ reconheceRepeticao = true } = {}) {
  const roteiro: ComportamentoDoEnvio[] = [];
  /** Cada pedido recebido, entregue ou não. */
  const pedidos: Entrega[] = [];
  /** O que chegou à caixa de alguém. */
  const entregues: Entrega[] = [];

  function entregar(entrega: Entrega) {
    const repetida =
      reconheceRepeticao && entregues.some((e) => e.envio.chave === entrega.envio.chave);
    if (!repetida) entregues.push(entrega);
  }

  const provedor: ProvedorDeEmail = {
    async enviar(mensagem, envio) {
      const comportamento = roteiro.shift() ?? "aceita";
      const entrega = { mensagem, envio };
      pedidos.push(entrega);
      if (comportamento === "fora_do_ar") throw new Error("Provedor fora do ar.");
      if (comportamento === "endereco_inexistente") return { situacao: "endereco_recusado" };
      if (typeof comportamento === "object" && "limite" in comportamento) {
        return { situacao: "limite", esperarSegundos: comportamento.limite };
      }
      if (typeof comportamento === "object") await comportamento.esperar;
      entregar(entrega);
      if (comportamento === "resposta_perdida") throw new Error("Sem resposta do provedor.");
      return { situacao: "aceito" };
    },
  };

  return {
    ...provedor,
    pedidos,
    entregues,
    programar(...comportamentos: ComportamentoDoEnvio[]) {
      roteiro.push(...comportamentos);
    },
  };
}
