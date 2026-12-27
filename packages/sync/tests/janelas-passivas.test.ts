import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type CicloDeSincronizacao, criarCicloDeSincronizacao } from "../ciclo.ts";
import type { Motor } from "../motor.ts";

const HORA = 60 * 60_000;
const CINCO_MINUTOS = 5 * 60_000;

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

function motorSintetico(aoSincronizar: () => void = () => {}) {
  const sincronizar = vi.fn(async () => {
    aoSincronizar();
    return { situacao: "em_dia" as const };
  });
  const registrar = vi.fn(async () => ({ entityId: "item", operationId: "operacao" }));
  const motor = { sincronizar, registrar, encerrar: vi.fn() } as unknown as Motor;
  return { motor, sincronizar, registrar };
}

it("usa a janela comum sem esperar mais de uma hora e sem atrasar retomada ou ação", async () => {
  vi.setSystemTime(HORA + 60_000);
  const { motor, sincronizar } = motorSintetico();
  const ciclo = criarCicloDeSincronizacao(motor, undefined, { deslocamentoDoAparelhoMs: 120_000 });
  await vi.advanceTimersByTimeAsync(0);
  expect(sincronizar).toHaveBeenCalledTimes(1);
  expect(ciclo.proximaTentativa()).toBe(HORA + 120_000);
  await vi.advanceTimersByTimeAsync(5_000);
  await ciclo.retomar();
  expect(sincronizar).toHaveBeenCalledTimes(2);
  await ciclo.registrar({} as never);
  await vi.advanceTimersByTimeAsync(0);
  expect(sincronizar).toHaveBeenCalledTimes(3);
  expect(ciclo.proximaTentativa()).toBe(HORA + 120_000);
  await vi.advanceTimersByTimeAsync(55_000);
  expect(sincronizar).toHaveBeenCalledTimes(4);
  // Essa o relógio pediu, sem uso: a próxima já vem duas janelas depois.
  expect(ciclo.proximaTentativa()).toBe(3 * HORA + 120_000);
  ciclo.encerrar();
});

it("corrige pela hora do serviço e informa o próximo horário no relógio local", async () => {
  vi.setSystemTime(HORA + 60_000);
  const { motor } = motorSintetico();
  const ciclo = criarCicloDeSincronizacao(motor, undefined, {
    horaComum: () => Date.now() + 30 * 60_000,
    deslocamentoDoAparelhoMs: 120_000,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(ciclo.proximaTentativa()).toBe(2 * HORA - 28 * 60_000);
  expect((ciclo.proximaTentativa() ?? 0) - Date.now()).toBeLessThanOrEqual(HORA);
  ciclo.encerrar();
});

it("mantém o prazo de uma hora se a hora comum mudar durante o repouso", async () => {
  let ajuste = 0;
  const { motor, sincronizar } = motorSintetico();
  const ciclo = criarCicloDeSincronizacao(motor, undefined, {
    horaComum: () => Date.now() + ajuste,
    deslocamentoDoAparelhoMs: 0,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(ciclo.proximaTentativa()).toBe(HORA);
  await vi.advanceTimersByTimeAsync(HORA / 2);
  ajuste = HORA / 2 + 1;
  ciclo.segundoPlano(true);
  expect(ciclo.proximaTentativa()).toBe(HORA);
  await vi.advanceTimersByTimeAsync(HORA / 2);
  expect(sincronizar).toHaveBeenCalledTimes(2);
  ciclo.encerrar();
});

it("valores ausentes ou inválidos preservam o intervalo anterior", async () => {
  for (const deslocamento of [undefined, -1, 180_001, Number.NaN]) {
    const { motor } = motorSintetico();
    const inicio = Date.now();
    const ciclo = criarCicloDeSincronizacao(motor, undefined, {
      ...(deslocamento === undefined ? {} : { deslocamentoDoAparelhoMs: deslocamento }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ciclo.proximaTentativa()).toBe(inicio + HORA);
    ciclo.encerrar();
  }
});

it("sem uso espaça para uma, duas e quatro horas; o uso volta a uma e lê na hora", async () => {
  const { motor, sincronizar } = motorSintetico();
  const ciclo = criarCicloDeSincronizacao(motor, undefined, { deslocamentoDoAparelhoMs: 0 });
  const horas: number[] = [];
  sincronizar.mockImplementation(async () => {
    horas.push(Date.now() / HORA);
    return { situacao: "em_dia" as const };
  });
  await vi.advanceTimersByTimeAsync(12 * HORA);
  expect(horas).toEqual([1, 3, 7, 11]);

  await ciclo.retomar();
  expect(horas.at(-1)).toBe(12);
  expect(ciclo.proximaTentativa()).toBe(13 * HORA);
  await vi.advanceTimersByTimeAsync(HORA);
  expect(ciclo.proximaTentativa()).toBe(15 * HORA);

  await ciclo.registrar({} as never);
  await vi.advanceTimersByTimeAsync(0);
  expect(ciclo.proximaTentativa()).toBe(14 * HORA);
  ciclo.encerrar();
});

/** Une intervalos até o repouso e conta os blocos civis de cinco minutos que eles tocam. */
function ocupacao(chamadas: readonly number[], inicio: number, fim: number) {
  const periodos = new Set<number>();
  let acordadoMs = 0;
  let aberto: number | undefined;
  let ate = 0;
  function registrar() {
    if (aberto === undefined) return;
    const de = Math.max(aberto, inicio);
    const limite = Math.min(ate, fim);
    if (de >= limite) return;
    acordadoMs += limite - de;
    const primeiro = Math.floor((de - inicio) / CINCO_MINUTOS);
    const ultimo = Math.floor((limite - 1 - inicio) / CINCO_MINUTOS);
    for (let periodo = primeiro; periodo <= ultimo; periodo++) periodos.add(periodo);
  }
  for (const quando of [...chamadas].sort((a, b) => a - b)) {
    if (aberto === undefined || quando >= ate) {
      registrar();
      aberto = quando;
      ate = quando + CINCO_MINUTOS;
    } else {
      ate = Math.max(ate, quando + CINCO_MINUTOS);
    }
  }
  registrar();
  return { periodos: periodos.size, acordadoMs };
}

it("simula cem aparelhos por um dia antes e depois do alinhamento", {
  timeout: 120_000,
}, async () => {
  async function simular(alinhado: boolean) {
    vi.setSystemTime(0);
    const chamadas: number[] = [];
    const porAparelho: number[][] = Array.from({ length: 100 }, () => []);
    const ciclos: CicloDeSincronizacao[] = [];
    for (let aparelho = 0; aparelho < 100; aparelho++) {
      setTimeout(() => {
        const { motor } = motorSintetico(() => {
          chamadas.push(Date.now());
          porAparelho[aparelho]?.push(Date.now());
        });
        ciclos.push(
          criarCicloDeSincronizacao(
            motor,
            undefined,
            alinhado ? { deslocamentoDoAparelhoMs: aparelho * 1_800 } : {},
          ),
        );
      }, aparelho * 36_000);
    }
    await vi.advanceTimersByTimeAsync(25 * HORA);
    for (const ciclo of ciclos) ciclo.encerrar();
    expect(ciclos).toHaveLength(100);
    for (const visitas of porAparelho) {
      for (let i = 1; i < visitas.length; i++) {
        const anterior = visitas[i - 1];
        const atual = visitas[i];
        if (anterior === undefined || atual === undefined) throw new Error("Visita ausente.");
        expect(atual - anterior).toBeLessThanOrEqual(4 * HORA);
      }
    }
    return ocupacao(chamadas, HORA, 25 * HORA);
  }
  const antes = await simular(false);
  const depois = await simular(true);
  // Cem aparelhos parados: o espaçamento sozinho já reduz; a janela comum reduz o resto.
  expect(antes).toEqual({ periodos: 91, acordadoMs: 27_048_000 });
  expect(depois).toEqual({ periodos: 14, acordadoMs: 3_347_400 });
});
