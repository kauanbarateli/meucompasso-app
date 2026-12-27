/**
 * As notas em edição, na memória da conta: o que ainda não foi salvo continua ali depois de a
 * pessoa trocar de nota ou de tela, e recarregar a página avisa antes.
 */
import { criarOperacao } from "@app/cliente/dados";
import { useCliente, useMemoriaDaConta, useRevalidar } from "@app/cliente/interface";
import { criarSalvamento, type NotaEmEdicao, type Salvamento } from "./salvamento.ts";

export interface Edicao {
  salvamento: Salvamento;
  /** Muda quando o texto de partida muda: o editor é remontado junto. */
  numero: number;
  arquivada: boolean;
  /** A data lida ao abrir; nula numa nota que ainda não existia. */
  alteradaEm: string | null;
}

let abertas = 0;

export function useEdicoes() {
  const { dados: porta, ids, relogio } = useCliente();
  const revalidar = useRevalidar();
  const [notas, mudou] = useMemoriaDaConta(
    "notas.em-edicao",
    () => new Map<string, Edicao>(),
    (atual) => [...atual.values()].some(({ salvamento }) => salvamento.pendente()),
  );

  return {
    notas,
    /** A edição que já estava aberta vale, a menos que o serviço tenha uma versão mais nova. */
    abrir(nota: NotaEmEdicao, alteradaEm: string | null, arquivada = false): Edicao {
      const anterior = notas.get(nota.id);
      // Parada ou já posta à parte, sem texto novo: a nota se lê de novo.
      const encerrada =
        anterior &&
        (anterior.salvamento.problema()?.tipo === "parada" || anterior.salvamento.aParte());
      const vale = !encerrada || anterior.salvamento.pendente();
      if (
        anterior &&
        vale &&
        (anterior.salvamento.pendente() ||
          nota.version === null ||
          (anterior.salvamento.versao() ?? 0) >= nota.version)
      ) {
        anterior.arquivada = arquivada;
        anterior.alteradaEm = alteradaEm ?? anterior.alteradaEm;
        return anterior;
      }
      let versao = nota.version;
      const salvamento: Salvamento = criarSalvamento({
        nota,
        operar: (comando, depoisDe) => ({
          ...criarOperacao(comando, { ids, relogio }),
          after: depoisDe,
        }),
        enviar: (operacao) => porta.enviar(operacao),
        novaVersao: () => ids.novo(),
        aoMudar() {
          mudou();
          // Gravou: a lista e as contagens mudaram.
          if (salvamento.versao() !== versao) {
            versao = salvamento.versao();
            revalidar(["cadernos", "notas"]);
          }
        },
      });
      abertas += 1;
      const edicao = { salvamento, alteradaEm, arquivada, numero: abertas };
      notas.set(nota.id, edicao);
      mudou();
      return edicao;
    },
    descartar(id: string) {
      if (notas.delete(id)) mudou();
    },
  };
}
