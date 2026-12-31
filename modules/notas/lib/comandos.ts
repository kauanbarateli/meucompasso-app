/** Os envelopes de cadernos e de exclusão. O texto das notas sai pelo salvamento. */
import {
  type Comando,
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useRef, useState } from "react";

export const criarCaderno = (id: string, name: string): Comando => ({
  command: "criarCaderno",
  entity_id: id,
  observed_version: null,
  changes: { name: { next: name } },
});

export const renomearCaderno = (
  caderno: { id: string; version: number; name: string },
  name: string,
): Comando => ({
  command: "renomearCaderno",
  entity_id: caderno.id,
  observed_version: caderno.version,
  changes: { name: { seen: caderno.name, next: name } },
});

export const excluirCaderno = (
  caderno: { id: string; version: number },
  destino: string,
): Comando => ({
  command: "excluirCaderno",
  entity_id: caderno.id,
  observed_version: caderno.version,
  changes: { deleted: { seen: false, next: true }, notes_to: { seen: null, next: destino } },
});

export const excluirNota = (id: string, versao: number): Comando => ({
  command: "excluirNota",
  entity_id: id,
  observed_version: versao,
  changes: {},
});

export const escolherVersao = (
  versao: { id: string; version: number },
  escolha: "nota" | "recusada" | "duas",
  notaVista: number | null,
  novaNota: string | null,
): Comando => ({
  command: "escolherVersaoDaNota",
  entity_id: versao.id,
  observed_version: versao.version,
  changes: {
    escolha: { seen: null, next: escolha },
    nota_vista: { seen: null, next: notaVista },
    nova_nota_id: { seen: null, next: novaNota },
  },
});

export const restaurarNota = (id: string, versao: number): Comando => ({
  command: "restaurarNota",
  entity_id: id,
  observed_version: versao,
  changes: { deleted: { seen: true, next: false } },
});

/** Devolve o motivo quando não entra. Sem resposta, o mesmo pedido sai como a mesma operação. */
export function useComando() {
  const { dados: porta, ids, relogio } = useCliente();
  const operacoes = useRef(new Map<string, Operacao>());
  const [enviando, setEnviando] = useState(false);

  async function enviar(comando: Comando): Promise<string | null> {
    const chave = JSON.stringify(comando);
    const operacao = operacoes.current.get(chave) ?? criarOperacao(comando, { ids, relogio });
    operacoes.current.set(chave, operacao);
    setEnviando(true);
    try {
      const recibo = await porta.enviar(operacao);
      operacoes.current.delete(chave);
      return recibo.result === "applied"
        ? null
        : (recibo.message ?? "Mudou em outro lugar. Confira e tente de novo.");
    } catch (erro) {
      if (erro instanceof FalhaGuardadaNaFila) return null;
      return erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar.";
    } finally {
      setEnviando(false);
    }
  }

  return { enviar, enviando };
}
