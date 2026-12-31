import {
  type Comando,
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
  type PortaDeDados,
} from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useRef, useState } from "react";
import { respostaCapturas } from "../contrato.ts";

export type Resultado =
  /** `semGravar`: o serviço deu a conversão por feita e não gravou o que foi pedido agora. */
  | { tipo: "aplicado"; semGravar?: boolean }
  /** Sem rede no Mac: está na fila, cifrado, e segue quando a rede voltar. */
  | { tipo: "neste_aparelho"; semGravar?: boolean }
  /**
   * `passo` diz qual dos comandos não entrou: os anteriores entraram. `semResposta`: não se sabe
   * se entrou, e só o reenvio da mesma operação responde.
   */
  | { tipo: "nao_entrou"; passo: number; mensagem: string; semResposta: boolean };

const RECUSA = "Mudou em outro lugar. Confira e tente de novo.";

/** A captura que o serviço já tem com este identificador, em qualquer das listas. */
export async function capturaGuardada(porta: PortaDeDados, id: string) {
  const lido = respostaCapturas.parse(await porta.consultar("capturas", { id }));
  const item = [...lido.pendentes, ...lido.arquivadas, ...lido.convertidas].find(
    (outra) => outra.id === id,
  );
  return (
    item && {
      version: item.version,
      text: item.text,
      convertida: lido.convertidas.some((outra) => outra.id === id),
    }
  );
}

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
    let semGravar = false;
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
          // Só a conversão: já feita, o serviço responde "aplicado" sem número de mudança.
          semGravar ||= comando.command === "converterCaptura" && recibo.change_number === null;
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
      return { tipo: neste ? "neste_aparelho" : "aplicado", semGravar };
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
  }

  return { emOrdem, enviando, noAr };
}
