import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useRef, useState } from "react";
import { useEstudosNoMac } from "./no-mac.tsx";

/** A mesma operação fica preparada enquanto uma resposta perdida puder ser reenviada. */
export function useEnvioEstudos() {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const anterior = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enviando = useRef(false);
  const [erro, setErro] = useState<string | null>(null);
  async function enviar(comando: Parameters<typeof criarOperacao>[0]): Promise<boolean> {
    if (enviando.current) return false;
    enviando.current = true;
    const chave = JSON.stringify(comando);
    const operacao =
      anterior.current?.chave === chave
        ? anterior.current.operacao
        : criarOperacao(comando, cliente);
    anterior.current = { chave, operacao };
    setOcupado(true);
    setErro(null);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      anterior.current = null;
      if (recibo.result === "applied") return true;
      setErro(
        local
          ? (recibo.message ?? "O curso mudou. Confira e tente de novo.")
          : (recibo.message ?? "Isto mudou em outro aparelho. Confira e tente novamente."),
      );
      return false;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) {
        anterior.current = null;
        return true;
      }
      setErro(
        falha instanceof FalhaDeDados && (!local || falha.codigo === "caderno_pendente")
          ? falha.message
          : "Não foi possível salvar. Tente novamente.",
      );
      return false;
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  }
  return { enviar, ocupado, erro, setErro };
}
