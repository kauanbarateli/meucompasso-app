// @vitest-environment node
/** O teto de chamadas e o que se sabe de um pedido que não voltou, na porta do app local. */
import { describe, expect, it } from "vitest";
import type { PortaDoClickUp, RespostaDaPorta } from "../contrato.ts";
import { CHAMADAS_POR_MINUTO, criarChamada, criarCota } from "../lib/porta-local.ts";

function montar() {
  let agora = Date.parse("2027-01-02T12:00:00Z");
  let responder: () => Promise<RespostaDaPorta> = async () => resposta(200);
  const contas: string[] = [];
  const porta: PortaDoClickUp = {
    conectar: async () => resposta(200),
    desconectar: async () => undefined,
    async pedir(conta) {
      contas.push(conta);
      return responder();
    },
  };
  const cota = criarCota(() => agora);
  return {
    contas,
    chamada: (conta = "101") => criarChamada(porta, cota, conta),
    andar(milissegundos: number) {
      agora += milissegundos;
    },
    agora: () => agora,
    responder(proxima: () => Promise<RespostaDaPorta>) {
      responder = proxima;
    },
  };
}

function resposta(status: number, cabecalhos: { retry?: string; reset?: string } = {}) {
  return {
    situacao: "resposta",
    status,
    corpo: "{}",
    retryAfter: cabecalhos.retry ?? null,
    rateLimitReset: cabecalhos.reset ?? null,
  } as const;
}

const pedido = (metodo = "GET") =>
  new Request("https://api.clickup.com/api/v2/task/t1?x=1", {
    method: metodo,
    ...(metodo !== "GET" && { body: "{}" }),
  });

describe("porta do ClickUp no app local", () => {
  it("segura a chamada que passaria de noventa no mesmo minuto", async () => {
    const porta = montar();
    const chamada = porta.chamada();
    for (let n = 0; n < CHAMADAS_POR_MINUTO; n += 1)
      expect((await chamada.transportar(pedido())).status).toBe(200);
    const segurada = await chamada.transportar(pedido());
    expect(segurada.status).toBe(429);
    expect(segurada.headers.get("retry-after")).toBe("60");
    expect(porta.contas).toHaveLength(90);
    // O teto é de cada conta.
    expect((await porta.chamada("202").transportar(pedido())).status).toBe(200);
    porta.andar(60_000);
    expect((await porta.chamada().transportar(pedido())).status).toBe(200);
  });

  it("guarda a espera pedida pelo ClickUp, dentro de um mínimo e um máximo", async () => {
    for (const [cabecalhos, segundos] of [
      [{ retry: "120" }, 120],
      [{ retry: "1" }, 5],
      [{ retry: "9999" }, 300],
      [{}, 60],
      [{ reset: "90" }, 90],
    ] as const) {
      const porta = montar();
      const reset = "reset" in cabecalhos ? porta.agora() / 1000 + Number(cabecalhos.reset) : null;
      porta.responder(async () =>
        resposta(429, { ...cabecalhos, ...(reset !== null && { reset: String(reset) }) }),
      );
      const recusada = await porta.chamada().transportar(pedido());
      expect(recusada.headers.get("retry-after")).toBe(String(segundos));
      porta.responder(async () => resposta(200));
      expect((await porta.chamada().transportar(pedido())).status).toBe(429);
      expect(porta.contas).toHaveLength(1);
      porta.andar(segundos * 1000);
      expect((await porta.chamada().transportar(pedido())).status).toBe(200);
    }
  });

  it("só admite que algo pode ter sido gravado quando o pedido pode ter saído", async () => {
    for (const [responder, podeTerGravado, falha] of [
      [async () => ({ situacao: "sem_internet" }), false, "sem_internet"],
      [async () => ({ situacao: "sem_chave" }), false, "sem_chave"],
      [async () => ({ situacao: "sem_resposta" }), true, "sem_resposta"],
      [() => Promise.reject(new Error("a ponte caiu")), true, "sem_resposta"],
    ] as [() => Promise<RespostaDaPorta>, boolean, string][]) {
      const porta = montar();
      porta.responder(responder);
      const chamada = porta.chamada();
      await expect(chamada.transportar(pedido("PUT"))).rejects.toThrow();
      expect(chamada).toMatchObject({ podeTerGravado, falha });
      const leitura = porta.chamada();
      await expect(leitura.transportar(pedido())).rejects.toThrow();
      expect(leitura.podeTerGravado).toBe(false);
    }
  });
});
