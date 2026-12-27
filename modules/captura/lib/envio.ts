import {
  type Comando,
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useRef, useState } from "react";

export type Resultado =
  | { tipo: "aplicado" }
  /** Sem rede no Mac: está na fila, cifrado, e segue quando a rede voltar. */
  | { tipo: "neste_aparelho" }
  /**
   * `passo` diz qual dos comandos não entrou: os anteriores entraram. `semResposta`: não se sabe
   * se entrou, e só o reenvio da mesma operação responde.
   */
  | { tipo: "nao_entrou"; passo: number; mensagem: string; semResposta: boolean };

const RECUSA = "Mudou em outro lugar. Confira e tente de novo.";

/**
 * Envia em ordem, cada um depois do anterior (`after`). Sem resposta, o mesmo conteúdo sai de novo
 * como a mesma operação, e o serviço responde com o recibo de antes em vez de gravar duas vezes.
 */
export function useEnvio() {
  const { dados: porta, ids, relogio } = useCliente();
  const operacoes = useRef(new Map<string, Operacao>());
  const noAr = useRef(false);
  const [enviando, setEnviando] = useState(false);

  async function emOrdem(comandos: readonly Comando[]): Promise<Resultado | null> {
    // O segundo clique chega antes de o botão aparecer ocupado.
    if (noAr.current) return null;
    noAr.current = true;
    setEnviando(true);
    let anterior: Operacao | null = null;
    let neste = false;
    try {
      for (const [passo, comando] of comandos.entries()) {
        const chave = JSON.stringify(comando);
        const operacao: Operacao = operacoes.current.get(chave) ?? {
          ...criarOperacao(comando, { ids, relogio }),
          after: anterior?.operation_id ?? null,
        };
        operacoes.current.set(chave, operacao);
        try {
          const recibo = await porta.enviar(operacao);
          if (recibo.result !== "applied") {
            operacoes.current.delete(chave);
            const mensagem = recibo.message ?? RECUSA;
            return { tipo: "nao_entrou", passo, mensagem, semResposta: false };
          }
        } catch (erro) {
          if (erro instanceof FalhaGuardadaNaFila) neste = true;
          else {
            const mensagem =
              erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar.";
            return { tipo: "nao_entrou", passo, mensagem, semResposta: true };
          }
        }
        anterior = operacao;
      }
      operacoes.current.clear();
      return { tipo: neste ? "neste_aparelho" : "aplicado" };
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
  }

  return { emOrdem, enviando, noAr };
}
