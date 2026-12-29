/** A porta de dados pela API, na mesma origem: o navegador manda o cookie sozinho. */
import { type Instante, instante } from "@app/base/tempo";
import {
  CONSULTAS_DE_FORA,
  CONSULTAS_NO_CORPO,
  FalhaDeDados,
  type PortaDeDados,
  type Recibo,
} from "./dados.ts";
import { idDoPedido } from "./diagnostico.ts";

/** Sem resposta neste tempo, a tela devolve o controle. Reenviar é seguro. */
const ESPERA = 15_000;
/** A consulta de fora lê várias páginas do provedor antes de responder. */
const ESPERA_DE_FORA = 60_000;
const LIMITE_KEEPALIVE = 64 * 1024;
// A cota do navegador vale para os envios da página, mesmo se a porta for recriada.
let bytesEmVoo = 0;
const SEM_RESPOSTA = "Sem resposta. Confira a conexão e tente de novo.";

function esperaInformada(resposta: Response): number | undefined {
  const valor = resposta.headers.get("retry-after");
  if (!valor) return undefined;
  if (/^\d+$/.test(valor)) {
    const segundos = Number(valor);
    return Number.isSafeInteger(segundos) ? segundos * 1000 : undefined;
  }
  const ate = Date.parse(valor);
  const referencia = Date.parse(resposta.headers.get("date") ?? "");
  return Number.isFinite(ate)
    ? Math.max(0, ate - (Number.isFinite(referencia) ? referencia : Date.now()))
    : undefined;
}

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
    let corpo: {
      data?: unknown;
      receipt?: Recibo;
      request_id?: unknown;
      error?: { code: string; message: string };
    };
    try {
      resposta = await buscar(caminho, {
        ...opcoes,
        headers: { ...opcoes.headers, "x-app-account": conta },
        signal: opcoes.signal ?? AbortSignal.timeout(ESPERA),
      });
      const hora = Date.parse(resposta.headers.get("date") ?? "");
      if (!Number.isNaN(hora)) aoSaberAHora?.(instante(new Date(hora).toISOString()));
    } catch {
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    }
    try {
      corpo = (await resposta.json()) as typeof corpo;
    } catch {
      // Uma recusa sem JSON ainda pode informar quando o próximo envio é permitido.
      if (resposta.ok) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      corpo = {};
    }
    if (!resposta.ok) {
      const { code = "indisponivel", message = SEM_RESPOSTA } = corpo.error ?? {};
      throw new FalhaDeDados(
        code,
        message,
        // Área desligada não é erro a investigar, e um código por consulta repetiria o aviso.
        resposta.status >= 500 && code !== "modulo_desligado"
          ? idDoPedido(corpo.request_id)
          : undefined,
        esperaInformada(resposta),
      );
    }
    return corpo;
  }

  return {
    conta,
    async consultar(nome, parametros, opcoes) {
      if (CONSULTAS_NO_CORPO.has(nome)) {
        const resposta = await pedir(`/api/v1/consultas/${nome}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parametros ?? {}),
          ...(opcoes?.sinal
            ? {
                signal: AbortSignal.any([
                  opcoes.sinal,
                  AbortSignal.timeout(CONSULTAS_DE_FORA.has(nome) ? ESPERA_DE_FORA : ESPERA),
                ]),
              }
            : CONSULTAS_DE_FORA.has(nome)
              ? { signal: AbortSignal.timeout(ESPERA_DE_FORA) }
              : {}),
        });
        return resposta.data;
      }
      const busca = parametros ? `?${new URLSearchParams(parametros)}` : "";
      return (
        await pedir(
          `/api/v1/consultas/${nome}${busca}`,
          opcoes?.sinal
            ? { signal: AbortSignal.any([opcoes.sinal, AbortSignal.timeout(ESPERA)]) }
            : {},
        )
      ).data;
    },
    async consultarComCorpo(nome, entrada) {
      if (!/^[a-z]+(?:\/[a-z]+)*$/.test(nome))
        throw new FalhaDeDados("invalido", "Consulta inválida.");
      return (
        await pedir(`/api/v1/${nome}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(entrada),
        })
      ).data;
    },
    async enviar(operacao) {
      const body = JSON.stringify(operacao);
      const bytes = new TextEncoder().encode(body).byteLength;
      const keepalive = bytesEmVoo + bytes <= LIMITE_KEEPALIVE;
      if (keepalive) bytesEmVoo += bytes;
      try {
        const { receipt } = await pedir("/api/v1/comandos", {
          method: "POST",
          // O serviço só lê um corpo grande de quem anuncia o comando.
          headers: { "content-type": "application/json", "x-app-command": operacao.command },
          body,
          ...(keepalive && { keepalive: true }),
        });
        if (!receipt) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
        return receipt;
      } finally {
        if (keepalive) bytesEmVoo -= bytes;
      }
    },
  };
}
