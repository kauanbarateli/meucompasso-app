/**
 * Pergunta enquanto a pessoa digita. O texto fica só na memória desta janela: fora do cache de
 * consultas, do endereço e do armazenamento do navegador.
 */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import { type RespostaDaBusca, respostaDaBusca } from "../contrato.ts";

export type ProcurarNoAparelho = (termo: string, grupo: string | null) => Promise<RespostaDaBusca>;

export type Achado =
  | { situacao: "carregando" }
  | { situacao: "lida"; resposta: RespostaDaBusca; noAparelho: boolean }
  | { situacao: "falhou"; motivo: "sem_internet" | "sem_permissao" | "outro" };

const ESPERA_DA_DIGITACAO = 200;
/** O índice ainda sendo lido é perguntado de novo daqui a pouco. */
const ESPERA_DO_INDICE = 2_000;

export function useBusca(
  termo: string,
  grupo: string | null,
  procurarNoAparelho: ProcurarNoAparelho | undefined,
) {
  const { dados: porta } = useCliente();
  /** A que pergunta a resposta guardada pertence: a de um texto anterior não vale para este. */
  const pergunta = JSON.stringify([termo, grupo]);
  const [guardado, setGuardado] = useState<{ pergunta: string; achado: Achado } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const vazio = termo === "";

  // biome-ignore lint/correctness/useExhaustiveDependencies: a tentativa repete a mesma pergunta.
  useEffect(() => {
    if (vazio) {
      setGuardado(null);
      return;
    }
    let vigente = true;
    let repetir: ReturnType<typeof setTimeout> | undefined;
    const responder = (achado: Achado) => setGuardado({ pergunta, achado });
    const perguntar = async () => {
      try {
        const parametros: Record<string, string> = { termo };
        if (grupo) parametros.grupo = grupo;
        const resposta = respostaDaBusca.parse(await porta.consultar("buscar", parametros));
        if (!vigente) return;
        responder({ situacao: "lida", resposta, noAparelho: false });
        if (resposta.preparando) repetir = setTimeout(perguntar, ESPERA_DO_INDICE);
      } catch (erro) {
        const codigo = erro instanceof FalhaDeDados ? erro.codigo : "outro";
        const semRede = codigo === "sem_resposta";
        const local = semRede
          ? await procurarNoAparelho?.(termo, grupo).catch(() => undefined)
          : undefined;
        if (!vigente) return;
        if (local) responder({ situacao: "lida", resposta: local, noAparelho: true });
        else
          responder({
            situacao: "falhou",
            motivo: semRede
              ? "sem_internet"
              : codigo === "sem_permissao"
                ? "sem_permissao"
                : "outro",
          });
      }
    };
    const espera = setTimeout(perguntar, ESPERA_DA_DIGITACAO);
    return () => {
      vigente = false;
      clearTimeout(espera);
      clearTimeout(repetir);
    };
  }, [porta, termo, grupo, pergunta, vazio, procurarNoAparelho, tentativa]);

  const achado: Achado =
    !vazio && guardado?.pergunta === pergunta ? guardado.achado : { situacao: "carregando" };
  return { achado, tentarDeNovo: () => setTentativa((n) => n + 1) };
}
