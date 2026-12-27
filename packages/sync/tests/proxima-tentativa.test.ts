/** O que a tela lê do ciclo: se há rodada no ar e quando a próxima sai. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { criarCicloDeSincronizacao } from "../ciclo.ts";
import type { Motor, Resultado } from "../motor.ts";

beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => vi.useRealTimers());

function motorQueResponde(...resultados: Resultado[]): Motor {
  const sincronizar = vi.fn(async () => resultados.shift() ?? { situacao: "em_dia" as const });
  return { sincronizar, encerrar: vi.fn() } as unknown as Motor;
}

it("diz quando a próxima sai: perto depois de uma falha, longe quando está em dia", async () => {
  const mudou = vi.fn();
  const ciclo = criarCicloDeSincronizacao(motorQueResponde({ situacao: "sem_rede" }), () => {}, {
    aoMudar: mudou,
  });
  expect(ciclo.emCurso()).toBe(true);
  expect(ciclo.proximaTentativa()).toBeNull();

  await vi.advanceTimersByTimeAsync(0);
  expect(ciclo.emCurso()).toBe(false);
  expect(ciclo.proximaTentativa()).toBe(1_002_000);
  expect(mudou).toHaveBeenCalledTimes(2);

  await vi.advanceTimersByTimeAsync(2_000);
  expect(ciclo.proximaTentativa()).toBe(1_002_000 + 60 * 60_000);
  ciclo.encerrar();
  expect(ciclo.proximaTentativa()).toBeNull();
});

it("pausado não marca tentativa nenhuma", async () => {
  const ciclo = criarCicloDeSincronizacao(
    motorQueResponde({ situacao: "pausado", codigo: "sem_sessao" }),
  );
  await vi.advanceTimersByTimeAsync(0);
  expect(ciclo.proximaTentativa()).toBeNull();
  ciclo.encerrar();
});
