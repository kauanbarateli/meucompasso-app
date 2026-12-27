import { instante } from "@app/base/tempo";
import pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { montarDiagnostico } from "../servidor/diagnostico.ts";

const agendadas = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock("next/server.js", () => ({
  after: (tarefa: () => Promise<void>) => agendadas.push(tarefa),
}));
const relogio = { agora: () => instante("2026-12-26T12:00:00.000Z") };
const registro = {
  evento: "consulta" as const,
  nome: null,
  canal: "web" as const,
  codigo: "indisponivel",
  duracao_ms: 5,
  request_id: "00000000-0000-7000-8000-000000000001",
};
afterEach(() => {
  agendadas.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("escreve somente o registro permitido quando a guarda está desligada", () => {
  vi.stubEnv("DIAGNOSTICO_ATIVO", "0");
  const saida = vi.spyOn(console, "error").mockImplementation(() => {});
  const diagnostico = montarDiagnostico({
    connectionString: "postgresql://localhost/teste",
    modulos: [],
    relogio,
  });
  diagnostico.registrar(registro);
  expect(JSON.parse(String(saida.mock.calls[0]?.[0]))).toEqual(registro);
});

it("escreve o registro permitido quando o banco falha", async () => {
  vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
  vi.spyOn(pg.Pool.prototype, "connect").mockRejectedValue(new Error("MARCADOR"));
  const saida = vi.spyOn(console, "error").mockImplementation(() => {});
  const diagnostico = montarDiagnostico({
    connectionString: "postgresql://localhost/teste",
    modulos: [],
    relogio,
  });
  diagnostico.registrar(registro);
  await agendadas.shift()?.();
  expect(JSON.parse(String(saida.mock.calls[0]?.[0]))).toEqual(registro);
  expect(JSON.stringify(saida.mock.calls)).not.toContain("MARCADOR");
});

it("registra sucesso como informação e preserva falhas no erro", () => {
  vi.stubEnv("DIAGNOSTICO_ATIVO", "0");
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const erro = vi.spyOn(console, "error").mockImplementation(() => {});
  const diagnostico = montarDiagnostico({
    connectionString: "postgresql://localhost/teste",
    modulos: [],
    relogio,
  });
  diagnostico.registrar({ ...registro, codigo: "ok" });
  diagnostico.registrar({ ...registro, codigo: "applied" });
  diagnostico.registrar({ ...registro, codigo: "ok", falha: { tipo: "Error", sqlstate: null } });
  diagnostico.registrar(registro);
  expect(info).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(info.mock.calls[0]?.[0]))).toEqual({ ...registro, codigo: "ok" });
  expect(erro).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(erro.mock.calls[0]?.[0]))).toMatchObject({
    codigo: "ok",
    falha: { tipo: "Error" },
  });
  expect(JSON.parse(String(erro.mock.calls[1]?.[0]))).toEqual(registro);
});
