import { afterEach, describe, expect, it, vi } from "vitest";
import { ErroDeDominio, exigir, naoEncontrado } from "../erros.ts";
import { criarGeradorDeIds } from "../gerador-de-ids.ts";
import { identificador } from "../identificadores.ts";
import { relogioControlado } from "../relogio.ts";
import { instante } from "../tempo.ts";

describe("erros com código", () => {
  it("carrega o código estável junto com o texto", () => {
    expect(() => exigir(false, "Informe o título.")).toThrow(
      expect.objectContaining({ codigo: "invalido", message: "Informe o título." }),
    );
    expect(() => naoEncontrado()).toThrow(ErroDeDominio);
    expect(() => naoEncontrado()).toThrow(expect.objectContaining({ codigo: "nao_encontrado" }));
  });
});

describe("relógio controlado", () => {
  it("só anda quando mandam", () => {
    const relogio = relogioControlado(instante("2026-03-17T02:30:00Z"));
    expect(relogio.agora()).toBe("2026-03-17T02:30:00.000Z");
    relogio.avancar(90_000);
    expect(relogio.agora()).toBe("2026-03-17T02:31:30.000Z");
  });
});

describe("identificadores", () => {
  const zeros = (bytes: Uint8Array) => bytes.fill(0);

  it("gera UUID versão 7 com o tempo do relógio e os bytes recebidos", () => {
    const relogio = relogioControlado(instante("2026-03-17T02:30:00.000Z"));
    const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: zeros });
    // 2026-03-17T02:30:00.000Z são 1773714600000 ms, ou 019cf9a0f040 em hexadecimal.
    expect(ids.novo()).toBe("019cf9a0-f040-7000-8000-000000000000");
  });

  it("aceita um identificador válido e recusa o resto", () => {
    expect(identificador("019CF9A3-D840-7000-8000-000000000000")).toBe(
      "019cf9a3-d840-7000-8000-000000000000",
    );
    expect(() => identificador("123")).toThrow(expect.objectContaining({ codigo: "invalido" }));
  });
});

describe("sem relógio nem fuso da máquina", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("nenhuma função da base lê o relógio do sistema", async () => {
    const DataReal = Date;
    class DataSemRelogio extends DataReal {
      constructor(...argumentos: unknown[]) {
        if (argumentos.length === 0) throw new Error("leu o relógio do sistema");
        super(...(argumentos as [number]));
      }
      static override now(): number {
        throw new Error("leu o relógio do sistema");
      }
    }
    vi.stubGlobal("Date", DataSemRelogio);

    const tempo = await import("../tempo.ts");
    const saoPaulo = tempo.fuso("America/Sao_Paulo");
    const agora = relogioControlado(tempo.instante("2026-03-17T02:30:00Z")).agora();
    const dia = tempo.diaCivilDe(agora, saoPaulo);
    expect(dia).toBe("2026-03-16");
    expect(tempo.intervaloDoDia(dia, saoPaulo).inicio).toBe("2026-03-16T03:00:00.000Z");
    expect(tempo.paredeDe(agora, saoPaulo)).toBe("2026-03-16T23:30");
    expect(tempo.instanteDaParede("2026-03-16", saoPaulo)).toBe("2026-03-16T03:00:00.000Z");
    expect(tempo.somarDias(dia, 1)).toBe("2026-03-17");
  });
});
