import { describe, expect, it, vi } from "vitest";
import { FalhaDeDados } from "../dados.ts";
import { executarLote } from "../lote.ts";

describe("execução de lote", () => {
  it("mantém até quatro envios no ar e identifica as falhas entre cinquenta", async () => {
    let noAr = 0;
    let maximo = 0;
    const trabalhos = Array.from({ length: 50 }, (_, indice) => ({
      id: String(indice),
      titulo: `Item ${indice}`,
      pedido: indice,
    }));
    const resultado = await executarLote(
      trabalhos,
      async (trabalho) => {
        noAr++;
        maximo = Math.max(maximo, noAr);
        await Promise.resolve();
        noAr--;
        if (trabalho.pedido === 17 || trabalho.pedido === 31) throw new Error("recusado");
        return trabalho.pedido;
      },
      { simultaneos: 20 },
    );
    expect(maximo).toBe(4);
    expect(resultado.enviados).toHaveLength(48);
    expect(resultado.falhas.map(({ trabalho }) => trabalho.titulo)).toEqual(["Item 17", "Item 31"]);
    expect(resultado.naoEnviados).toEqual([]);
  });
  it("informa o que não saiu quando a pessoa interrompe", async () => {
    const controle = new AbortController();
    const trabalhos = [0, 1, 2].map((n) => ({ id: String(n), titulo: String(n), pedido: n }));
    const resultado = await executarLote(
      trabalhos,
      async (trabalho) => {
        controle.abort();
        return trabalho.pedido;
      },
      { sinal: controle.signal, simultaneos: 1 },
    );
    expect(resultado.enviados).toHaveLength(1);
    expect(resultado.naoEnviados.map(({ id }) => id)).toEqual(["1", "2"]);
  });
});

it("só oferece inverso para uma alteração que teve recibo e número de mudança", async () => {
  const { podeDesfazer } = await import("../lote.ts");
  expect(podeDesfazer({ result: "applied", version: 2, change_number: 10 })).toBe(true);
  expect(podeDesfazer({ result: "applied", version: 2, change_number: null })).toBe(false);
  expect(podeDesfazer({ result: "conflict", version: 2, change_number: null })).toBe(false);
  expect(podeDesfazer({ result: "applied", version: null, change_number: 10 })).toBe(false);
});

it("guarda o envelope em uma falha sem resposta e não anuncia conflito como sucesso", async () => {
  const { prepararLote, enviarLote } = await import("../lote.ts");
  const { instante } = await import("@app/base/tempo");
  const { identificador } = await import("@app/base/identificadores");
  let sequencia = 0;
  const trabalhos = prepararLote(
    ["a", "b", "c"].map((entity_id) => ({
      titulo: entity_id,
      comando: {
        command: "concluirTarefa",
        entity_id,
        observed_version: 1,
        changes: { status: { seen: "open", next: "done" } },
      },
    })),
    {
      ids: {
        novo: () =>
          identificador(`01970000-0000-7000-8000-${String(++sequencia).padStart(12, "0")}`),
      },
      relogio: { agora: () => instante("2026-12-27T12:00:00Z") },
    },
  );
  const vistos: string[] = [];
  const porta = {
    enviar: async (pedido: (typeof trabalhos)[number]["pedido"]) => {
      vistos.push(pedido.operation_id);
      if (
        pedido.entity_id === "c" &&
        vistos.filter((id) => id === pedido.operation_id).length === 1
      )
        throw new Error("sem resposta");
      return {
        operation_id: pedido.operation_id,
        entity_id: pedido.entity_id,
        result: pedido.entity_id === "b" ? ("conflict" as const) : ("applied" as const),
        code: null,
        message: null,
        version: 2,
        change_number: 1,
      };
    },
  };
  const resultado = await enviarLote(trabalhos, porta);
  expect(resultado.enviados.map(({ trabalho }) => trabalho.id)).toEqual(["a"]);
  expect(resultado.falhas.map(({ trabalho }) => trabalho.id)).toEqual(["b", "c"]);
  await enviarLote(
    resultado.falhas.filter(({ trabalho }) => trabalho.id === "c").map(({ trabalho }) => trabalho),
    porta,
  );
  expect(vistos).toEqual([
    trabalhos[0]?.pedido.operation_id,
    trabalhos[1]?.pedido.operation_id,
    trabalhos[2]?.pedido.operation_id,
    trabalhos[2]?.pedido.operation_id,
  ]);
  expect(vistos[0]).not.toBe(vistos[1]);
});

it("aguarda o prazo do serviço antes de iniciar outro envio", async () => {
  vi.useFakeTimers();
  try {
    const iniciados: number[] = [];
    const trabalhos = [1, 2].map((n) => ({ id: String(n), titulo: String(n), pedido: n }));
    const lote = executarLote(
      trabalhos,
      async ({ pedido }) => {
        iniciados.push(pedido);
        if (pedido === 1) throw new FalhaDeDados("limite", "Aguarde.", undefined, 3000);
        return pedido;
      },
      { simultaneos: 1 },
    );
    await vi.advanceTimersByTimeAsync(2999);
    expect(iniciados).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1);
    const resultado = await lote;
    expect(iniciados).toEqual([1, 2]);
    expect(resultado.falhas).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

it("mantém o andamento isolado por conta e lista o que não saiu", async () => {
  const { avisosDaConta, dispensarAvisoDeLote } = await import("../lote.ts");
  const controle = new AbortController();
  const trabalhos = ["um", "dois"].map((id) => ({ id, titulo: `Registro ${id}`, pedido: id }));
  const resultado = await executarLote(
    trabalhos,
    async ({ pedido }) => {
      controle.abort();
      return pedido;
    },
    { sinal: controle.signal, simultaneos: 1, acompanhamento: { conta: "conta-a", acao: "Ação" } },
  );
  expect(resultado.naoEnviados).toHaveLength(1);
  const aviso = avisosDaConta("conta-a").at(-1);
  expect(aviso).toMatchObject({
    ativo: false,
    concluidos: 1,
    naoEnviados: [{ id: "dois", titulo: "Registro dois" }],
  });
  expect(avisosDaConta("conta-b")).toEqual([]);
  if (!aviso) throw new Error("Falta o aviso.");
  dispensarAvisoDeLote("conta-b", aviso.id);
  expect(avisosDaConta("conta-a")).toContain(aviso);
  dispensarAvisoDeLote("conta-a", aviso.id);
  expect(avisosDaConta("conta-a")).not.toContain(aviso);
});
