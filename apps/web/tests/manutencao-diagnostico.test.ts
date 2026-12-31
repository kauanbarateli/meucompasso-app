import { instante } from "@app/base/tempo";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const testes = vi.hoisted(() => ({
  tarefas: [] as (() => Promise<void>)[],
  conferirFila: vi.fn(),
  limpar: vi.fn(),
  conferirFilaNaVisita: vi.fn(),
  avisarFila: vi.fn(),
}));
vi.mock("next/server.js", () => ({
  after: (tarefa: () => Promise<void>) => testes.tarefas.push(tarefa),
}));
vi.mock("@app/servidor/diagnostico", async (original) => ({
  ...(await original<typeof import("@app/servidor/diagnostico")>()),
  criarGuardaDiagnostica: () => ({
    conferirFila: testes.conferirFila,
    limpar: testes.limpar,
    conferirFilaNaVisita: testes.conferirFilaNaVisita,
    avisarFila: testes.avisarFila,
  }),
}));

import { montarDiagnostico } from "../servidor/diagnostico.ts";

const agora = instante("2026-12-26T12:00:00.000Z");
const montar = () =>
  montarDiagnostico({
    connectionString: "postgresql://localhost/teste",
    modulos: [],
    relogio: { agora: () => agora },
  });
beforeEach(() => {
  testes.tarefas.length = 0;
  testes.conferirFila.mockReset().mockResolvedValue(undefined);
  testes.limpar.mockReset().mockResolvedValue(undefined);
  testes.conferirFilaNaVisita.mockReset();
  testes.avisarFila.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

it("agenda na limpeza a conferência da fila e a remoção, sem visita extra na volta comum", async () => {
  vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
  const diagnostico = montar();
  expect(diagnostico.diagnosticoDaFila).toEqual({
    conferir: testes.conferirFilaNaVisita,
    avisar: testes.avisarFila,
  });
  diagnostico.manter(false);
  expect(testes.tarefas).toHaveLength(0);
  diagnostico.manter(true);
  expect(testes.tarefas).toHaveLength(1);
  expect(testes.conferirFila).not.toHaveBeenCalled();
  await testes.tarefas[0]?.();
  expect(testes.conferirFila).toHaveBeenCalledExactlyOnceWith(agora);
  expect(testes.limpar).toHaveBeenCalledExactlyOnceWith(agora);
  expect(testes.conferirFila.mock.invocationCallOrder[0]).toBeLessThan(
    testes.limpar.mock.invocationCallOrder[0] ?? Infinity,
  );
});

it("conta falhas de manutenção separadamente e ainda tenta limpar se a fila falhar", async () => {
  vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
  testes.conferirFila.mockRejectedValue(new Error("MARCADOR"));
  testes.limpar.mockRejectedValue(new Error("MARCADOR"));
  const diagnostico = montar();
  diagnostico.manter(true);
  await testes.tarefas[0]?.();
  expect(testes.conferirFila).toHaveBeenCalledExactlyOnceWith(agora);
  expect(testes.limpar).toHaveBeenCalledExactlyOnceWith(agora);
  expect(diagnostico.contadores()).toEqual({ falhasDeManutencao: 2 });
});

it("com diagnóstico desligado não confere a fila, mas mantém a limpeza diária", async () => {
  vi.stubEnv("DIAGNOSTICO_ATIVO", "0");
  const diagnostico = montar();
  expect(diagnostico.diagnosticoDaFila).toBeUndefined();
  diagnostico.manter(true);
  await testes.tarefas[0]?.();
  expect(testes.conferirFila).not.toHaveBeenCalled();
  expect(testes.limpar).toHaveBeenCalledExactlyOnceWith(agora);
});
