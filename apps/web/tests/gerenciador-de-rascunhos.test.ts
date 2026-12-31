import { webcrypto } from "node:crypto";
import {
  confirmarNavegadorAutorizado,
  limparRascunhosDoNavegador,
  reservarGeracaoDeRascunhos,
} from "@app/cliente/rascunho";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarGerenciadorDeRascunhos } from "../telas/gerenciador-de-rascunhos.ts";

const CONTA = "00000000-0000-4000-8000-0000000000a1";
const CHAVE = Buffer.alloc(32, 7).toString("base64");
const chegou = () => Response.json({ data: { autorizado: true, chave: CHAVE } });
const falhou = () => Response.json({}, { status: 503 });
const semRede = () => {
  throw new TypeError("Failed to fetch");
};

let resposta: () => Response;
let pedidos: string[];
let janela: EventTarget;
let pagina: EventTarget & { visibilityState: string };
let porta: ReturnType<typeof criarGerenciadorDeRascunhos>;
let fontes: Parameters<typeof reservarGeracaoDeRascunhos>[0];

/** Deixa a trava, a cifra e o pedido programado terminarem, sem andar o relógio. */
const assentar = async () => {
  for (let i = 0; i < 20; i++) await new Promise((pronto) => setImmediate(pronto));
};
const passar = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await assentar();
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const guardado = new Map<string, string>();
  const armazenamento = {
    getItem: (chave: string) => guardado.get(chave) ?? null,
    setItem: (chave: string, valor: string) => void guardado.set(chave, valor),
    removeItem: (chave: string) => void guardado.delete(chave),
  };
  let fila: Promise<unknown> = Promise.resolve();
  const trava = {
    request<T>(_nome: string, ...resto: unknown[]): Promise<T> {
      const trabalho = resto.at(-1) as () => Promise<T>;
      const resultado = fila.then(trabalho);
      fila = resultado.catch(() => {});
      return resultado;
    },
  };
  janela = new EventTarget();
  pagina = Object.assign(new EventTarget(), { visibilityState: "visible" });
  pedidos = [];
  resposta = falhou;
  vi.stubGlobal("window", janela);
  vi.stubGlobal("document", pagina);
  vi.stubGlobal("localStorage", armazenamento);
  vi.stubGlobal("navigator", { locks: trava });
  vi.stubGlobal("fetch", async (_url: string, opcoes: { headers: Record<string, string> }) => {
    pedidos.push(opcoes.headers["x-app-account"] as string);
    return resposta();
  });
  // Este navegador já tinha sido marcado como da pessoa.
  fontes = { armazenamento, trava, cifra: webcrypto as unknown as Crypto };
  const geracao = await reservarGeracaoDeRascunhos({ ...fontes, autorizado: true });
  await confirmarNavegadorAutorizado({ ...fontes, geracaoEsperada: geracao as string });
  porta = criarGerenciadorDeRascunhos(CONTA);
});
afterEach(() => {
  porta.fechar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function abrirComTela() {
  porta.iniciar();
  const fechar = porta.usar();
  await assentar();
  return fechar;
}

describe("a chave do rascunho que não chega", () => {
  it.each([
    ["erro do serviço", falhou],
    ["rede caída", semRede],
  ])("com %s, é pedida de novo em 2, 8 e 30 s, e para", async (_nome, falha) => {
    resposta = falha;
    await abrirComTela();
    expect(pedidos).toHaveLength(1);
    await passar(1_999);
    expect(pedidos).toHaveLength(1);
    await passar(1);
    expect(pedidos).toHaveLength(2);
    await passar(8_000);
    expect(pedidos).toHaveLength(3);
    await passar(30_000);
    expect(pedidos).toHaveLength(4);
    await passar(600_000);
    expect(pedidos).toHaveLength(4);
    expect(porta.estado()).toBe("indisponivel");
  });

  it("chegando na segunda, a porta liga, avisa quem olha e não pede mais", async () => {
    await abrirComTela();
    const avisos = vi.fn();
    porta.observar(avisos);
    resposta = chegou;
    await passar(2_000);
    expect(porta.estado()).toBe("ligado");
    expect(avisos).toHaveBeenCalled();
    await passar(600_000);
    expect(pedidos).toEqual([CONTA, CONTA]);
  });

  it("sem falha, não há pedido a mais", async () => {
    resposta = chegou;
    await abrirComTela();
    await passar(600_000);
    expect(pedidos).toHaveLength(1);
  });

  it.each([401, 403, 410, 426])("recusada com %i, não é pedida de novo", async (status) => {
    resposta = () => Response.json({}, { status });
    await abrirComTela();
    await passar(600_000);
    expect(pedidos).toHaveLength(1);
  });

  it("sem tela de rascunho aberta espera, e a tela que abre começa a contagem", async () => {
    porta.iniciar();
    await assentar();
    await passar(600_000);
    expect(pedidos).toHaveLength(1);
    const fechar = porta.usar();
    await passar(2_000);
    expect(pedidos).toHaveLength(2);
    fechar();
    await passar(600_000);
    expect(pedidos).toHaveLength(2);
  });

  it("com a aba oculta não é pedida, e a volta à vista pede como antes", async () => {
    await abrirComTela();
    pagina.visibilityState = "hidden";
    pagina.dispatchEvent(new Event("visibilitychange"));
    await passar(600_000);
    expect(pedidos).toHaveLength(1);
    pagina.visibilityState = "visible";
    pagina.dispatchEvent(new Event("visibilitychange"));
    await assentar();
    expect(pedidos).toHaveLength(2);
  });

  it("a porta fechada na troca de conta, ou a saída do navegador, cancela a espera", async () => {
    await abrirComTela();
    porta.fechar();
    await passar(600_000);
    expect(pedidos).toHaveLength(1);

    porta = criarGerenciadorDeRascunhos(CONTA);
    await abrirComTela();
    expect(pedidos).toHaveLength(2);
    await limparRascunhosDoNavegador(fontes);
    await passar(600_000);
    expect(pedidos).toHaveLength(2);
    expect(porta.estado()).toBe("indisponivel");
  });
});
