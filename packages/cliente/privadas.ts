/** Operações privadas na mesma origem; valores sensíveis só seguem no corpo. */
import { FalhaDeDados, type Operacao, type Recibo } from "./dados.ts";
import { criarDadosHttp } from "./http.ts";
import { type CanalDaPonte, recusaDoPedido } from "./mac.ts";

const SEM_RESPOSTA = "Sem resposta. Confira a conexão e tente de novo.";

export function criarOperacoesPrivadasHttp(
  conta: string,
  buscar: typeof fetch = (entrada, opcoes) => fetch(entrada, opcoes),
) {
  return {
    async executar(
      nome: string,
      entrada: unknown,
      opcoes?: { keepalive?: boolean },
    ): Promise<{ data: unknown; authorization?: string }> {
      if (!/^[a-z][A-Za-z]{0,63}$/.test(nome))
        throw new FalhaDeDados("invalido", "Operação inválida.");
      let resposta: Response;
      let corpo: {
        data?: unknown;
        authorization?: string;
        error?: { code?: string; message?: string };
      };
      try {
        resposta = await buscar(`/api/v1/privadas/${nome}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-app-account": conta },
          body: JSON.stringify(entrada),
          keepalive: opcoes?.keepalive ?? false,
          signal: AbortSignal.timeout(15_000),
        });
        corpo = (await resposta.json()) as typeof corpo;
      } catch {
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      if (!resposta.ok)
        throw new FalhaDeDados(
          corpo.error?.code ?? "indisponivel",
          corpo.error?.message ?? SEM_RESPOSTA,
        );
      return {
        data: corpo.data,
        ...(corpo.authorization && { authorization: corpo.authorization }),
      };
    },
  };
}

function representavel(valor: unknown, niveis: number): boolean {
  if (valor === null || typeof valor === "string" || typeof valor === "boolean") return true;
  if (typeof valor === "number") return Number.isFinite(valor);
  if (niveis === 0) return false;
  if (Array.isArray(valor)) return valor.every((item) => representavel(item, niveis - 1));
  if (
    !valor ||
    typeof valor !== "object" ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(valor))
  )
    return false;
  return Object.values(valor).every(
    (item) => item === undefined || representavel(item, niveis - 1),
  );
}

/** Os pedidos privados usam um caminho separado da cópia e nunca entram na fila local. */
export function recusaDoPedidoPrivado(pedido: unknown): import("./mac.ts").RecusaDaPonte | null {
  if (!pedido || typeof pedido !== "object" || Array.isArray(pedido) || !representavel(pedido, 32))
    return "mensagem_invalida";
  const valor = pedido as Record<string, unknown>;
  let tamanho: number;
  try {
    tamanho = new TextEncoder().encode(JSON.stringify(pedido)).length;
  } catch {
    return "mensagem_invalida";
  }
  if (tamanho > 1_048_576) return "grande_demais";
  if (valor.contract !== "ponte-mac/v1") return "contrato_desconhecido";
  if (valor.type === "privada") {
    if (
      Object.keys(valor).sort().join(",") !== "contract,input,name,type" ||
      typeof valor.name !== "string" ||
      !/^[a-z][A-Za-z0-9]{0,63}$/.test(valor.name) ||
      !valor.input ||
      typeof valor.input !== "object" ||
      Array.isArray(valor.input) ||
      new TextEncoder().encode(JSON.stringify(valor.input)).length > 256 * 1024
    )
      return "campo_invalido";
    return null;
  }
  if (valor.type === "enviarPrivado") {
    if (
      Object.keys(valor).sort().join(",") !== "contract,operation,type" ||
      !valor.operation ||
      typeof valor.operation !== "object" ||
      Array.isArray(valor.operation)
    )
      return "campo_invalido";
    const { authorization, ...operation } = valor.operation as Record<string, unknown>;
    if (
      authorization !== undefined &&
      (typeof authorization !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(authorization))
    )
      return "campo_invalido";
    return recusaDoPedido({ contract: "ponte-mac/v1", type: "enviar", operation });
  }
  return "tipo_desconhecido";
}

export function criarOperacoesPrivadas(
  conta: string,
  buscar: typeof fetch = (entrada, opcoes) => fetch(entrada, opcoes),
  canal?: CanalDaPonte,
) {
  const webkit = (globalThis as { webkit?: { messageHandlers?: { ponte?: CanalDaPonte } } }).webkit;
  const ponte = canal ?? webkit?.messageHandlers?.ponte;
  const http = criarOperacoesPrivadasHttp(conta, buscar);
  async function pedir(tipo: "data" | "receipt", pedido: object): Promise<unknown> {
    const mensagem = { contract: "ponte-mac/v1", ...pedido };
    if (recusaDoPedidoPrivado(mensagem)) throw new FalhaDeDados("invalido", "Confira o pedido.");
    let resposta: unknown;
    try {
      resposta = await ponte?.postMessage(mensagem);
    } catch {
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    }
    if (!resposta || typeof resposta !== "object")
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    const corpo = resposta as {
      contract?: string;
      ok?: boolean;
      data?: unknown;
      receipt?: unknown;
      error?: { code?: string; message?: string };
    };
    if (corpo.contract !== "ponte-mac/v1") throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    if (corpo.ok === false)
      throw new FalhaDeDados(
        corpo.error?.code ?? "sem_resposta",
        corpo.error?.message ?? SEM_RESPOSTA,
      );
    if (corpo.ok !== true || !Object.hasOwn(corpo, tipo))
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    return corpo[tipo];
  }
  return {
    async executar(
      nome: string,
      entrada: unknown,
      opcoes?: { keepalive?: boolean },
    ): Promise<{ data: unknown; authorization?: string }> {
      if (!ponte) return http.executar(nome, entrada, opcoes);
      const resposta = await pedir("data", { type: "privada", name: nome, input: entrada });
      if (!resposta || typeof resposta !== "object" || !Object.hasOwn(resposta, "data"))
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      const valor = resposta as { data: unknown; authorization?: unknown };
      if (
        valor.authorization !== undefined &&
        (typeof valor.authorization !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(valor.authorization))
      )
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      return {
        data: valor.data,
        ...(typeof valor.authorization === "string" && { authorization: valor.authorization }),
      };
    },
    async enviar(operation: Operacao & { authorization?: string }): Promise<Recibo> {
      if (!ponte) return criarDadosHttp(conta, { buscar }).enviar(operation);
      const recibo = await pedir("receipt", { type: "enviarPrivado", operation });
      if (!recibo || typeof recibo !== "object")
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      return recibo as Recibo;
    },
  };
}
