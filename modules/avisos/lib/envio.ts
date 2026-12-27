/** Um envio de cada vez. Sem resposta, o mesmo pedido sai de novo como a mesma operação. */
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useRef, useState } from "react";

export function useEnvio() {
  const { dados: porta, ids, relogio } = useCliente();
  const anterior = useRef<{ conteudo: string; operacao: Operacao } | null>(null);
  const noAr = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  /** Verdadeiro quando o serviço aplicou. */
  async function enviar(comando: Parameters<typeof criarOperacao>[0]): Promise<boolean> {
    if (noAr.current) return false;
    noAr.current = true;
    setEnviando(true);
    setFalha(null);
    const conteudo = JSON.stringify(comando);
    const operacao =
      anterior.current?.conteudo === conteudo
        ? anterior.current.operacao
        : criarOperacao(comando, { ids, relogio });
    anterior.current = { conteudo, operacao };
    try {
      const recibo = await porta.enviar(operacao);
      anterior.current = null;
      if (recibo.result === "applied") return true;
      setFalha(recibo.message ?? "Isto mudou em outro lugar. Feche e confira.");
    } catch (erro) {
      setFalha(
        erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
    return false;
  }

  return { enviar, enviando, falha, noAr };
}
