/** A porta de dados pela API, na mesma origem: o navegador manda o cookie sozinho. */
import { type Instante, instante } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados, type Recibo } from "./dados.ts";

/** Sem resposta neste tempo, a tela devolve o controle. Reenviar é seguro. */
const ESPERA = 15_000;
const SEM_RESPOSTA = "Sem resposta. Confira a conexão e tente de novo.";

export function criarDadosHttp(
  /**
   * A conta para a qual a tela foi montada. Vai em todo pedido: se outra entrou no mesmo
   * navegador, o serviço recusa em vez de gravar ou mostrar nela.
   */
  conta: string,
  {
    // Chamada solta: o `fetch` guardado em variável perde o `this` no navegador.
    buscar = (entrada, opcoes) => fetch(entrada, opcoes),
    aoSaberAHora,
  }: {
    buscar?: typeof fetch;
    /** A hora do serviço, dita em cada resposta: com ela a casca corrige o próprio relógio. */
    aoSaberAHora?: (doServico: Instante) => void;
  } = {},
): PortaDeDados {
  async function pedir(caminho: string, opcoes: RequestInit = {}) {
    let resposta: Response;
    let corpo: { data?: unknown; receipt?: Recibo; error?: { code: string; message: string } };
    try {
      resposta = await buscar(caminho, {
        ...opcoes,
        headers: { ...opcoes.headers, "x-app-account": conta },
        signal: AbortSignal.timeout(ESPERA),
      });
      const hora = Date.parse(resposta.headers.get("date") ?? "");
      if (!Number.isNaN(hora)) aoSaberAHora?.(instante(new Date(hora).toISOString()));
      corpo = await resposta.json();
    } catch {
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    }
    if (!resposta.ok) {
      const { code = "indisponivel", message = SEM_RESPOSTA } = corpo.error ?? {};
      throw new FalhaDeDados(code, message);
    }
    return corpo;
  }

  return {
    conta,
    async consultar(nome, parametros) {
      const busca = parametros ? `?${new URLSearchParams(parametros)}` : "";
      return (await pedir(`/api/v1/consultas/${nome}${busca}`)).data;
    },
    async enviar(operacao) {
      const { receipt } = await pedir("/api/v1/comandos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(operacao),
      });
      if (!receipt) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      return receipt;
    },
  };
}
