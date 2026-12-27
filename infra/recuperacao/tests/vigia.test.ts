import { afterEach, expect, it, vi } from "vitest";
import { criarVigiaDaCopia } from "../vigia.ts";

afterEach(() => vi.useRealTimers());

it("desperta após mudança, alerta e repete pela reserva até copiar sem duplicar em paralelo", async () => {
  vi.useFakeTimers();
  let idade: number | null = 45 * 60_000;
  let tentativas = 0;
  const avisos: string[] = [];
  const falhas: string[] = [];
  const vigia = criarVigiaDaCopia({
    agora: () => new Date("2026-12-27T10:45:00Z"),
    medir: async () => ({ idadeMs: idade, contagem: idade === null ? 0 : 1 }),
    copiar: async () => {
      tentativas++;
      if (tentativas === 1) throw new Error("sintético");
      idade = null;
    },
    informar: async (situacao) => {
      if (avisos.at(-1) !== situacao) avisos.push(situacao);
    },
    falha: (codigo) => falhas.push(codigo),
    protecaoLigada: () => true,
  });
  vigia.iniciarReserva();
  await vi.advanceTimersByTimeAsync(0);
  expect(tentativas).toBe(1);
  expect(avisos).toEqual(["incidente"]);
  expect(falhas).toEqual(["COPIA_INDISPONIVEL"]);
  await vi.advanceTimersByTimeAsync(9 * 60_000 + 59_999);
  expect(tentativas).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(tentativas).toBe(2);
  expect(avisos).toEqual(["incidente", "sem_pendencia"]);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(tentativas).toBe(2);
  await vigia.encerrar();
});
