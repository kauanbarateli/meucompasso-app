/** Um envio de cada vez. Sem resposta, o mesmo pedido sai de novo como a mesma operação. */
import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
  type Recibo,
} from "@app/cliente/dados";
import { useCliente, useRevalidar } from "@app/cliente/interface";
import { useRef, useState } from "react";

type Comando = Parameters<typeof criarOperacao>[0];

/** O que as outras telas leem e um comando daqui pode mudar. */
const AFETADAS = ["projetos", "projetosDasTarefas", "tarefasDeHoje", "tarefasDoSeuDia"];

export function useEnvio() {
  const { dados: porta, ids, relogio } = useCliente();
  const revalidar = useRevalidar();
  const anterior = useRef<{ conteudo: string; operacao: Operacao } | null>(null);
  const noAr = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  /** A falha do último envio, ou o recibo recusado: diz se houve resposta. */
  const causa = useRef<unknown>(undefined);

  /**
   * O recibo, quando o serviço aplicou, ou a versão que ele vai gravar, quando a mudança ficou na
   * fila deste aparelho. Senão, nulo, e `falha` diz o motivo.
   */
  async function enviar(comando: Comando): Promise<Pick<Recibo, "version"> | null> {
    if (noAr.current) return null;
    noAr.current = true;
    setEnviando(true);
    setFalha(null);
    causa.current = undefined;
    const conteudo = JSON.stringify(comando);
    const operacao =
      anterior.current?.conteudo === conteudo
        ? anterior.current.operacao
        : criarOperacao(comando, { ids, relogio });
    anterior.current = { conteudo, operacao };
    try {
      const recibo = await porta.enviar(operacao);
      anterior.current = null;
      revalidar(AFETADAS);
      if (recibo.result === "applied") return recibo;
      causa.current = recibo;
      setFalha(recibo.message ?? "Isto mudou em outro lugar. Confira e tente de novo.");
    } catch (erro) {
      if (erro instanceof FalhaGuardadaNaFila) {
        anterior.current = null;
        revalidar(AFETADAS);
        return { version: (comando.observed_version ?? 0) + 1 };
      }
      causa.current = erro;
      setFalha(
        erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
    return null;
  }

  return { enviar, enviando, falha, causa, noAr };
}
