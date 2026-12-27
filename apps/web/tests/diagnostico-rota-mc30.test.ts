import { instante } from "@app/base/tempo";
import { criarRecebimentoDeDiagnostico } from "@app/servidor/diagnostico";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("../servidor/montagem.ts");
  vi.unstubAllEnvs();
});

it("diagnóstico ativo não associa evento à sessão que o enviou", async () => {
  const registrar = vi.fn();
  const receber = criarRecebimentoDeDiagnostico({
    registrar,
    origem: "https://exemplo.invalid",
    telas: { tarefas: "tarefas" },
    relogio: { agora: () => instante("2026-12-26T14:00:00.000Z") },
    gerarId: () => "00000000-0000-7000-8000-000000000001",
  });
  vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
  vi.doMock("../servidor/montagem.ts", () => ({
    montagem: () => ({ receberDiagnostico: receber }),
  }));
  const { POST } = await import("../app/api/operacao/diagnostico/route.ts");
  const pedir = (marca: string) =>
    POST(
      new Request("https://exemplo.invalid/api/operacao/diagnostico", {
        method: "POST",
        headers: {
          origin: "https://exemplo.invalid",
          "content-type": "application/json",
          cookie: `sessao=${marca}`,
          "x-app-account": marca,
        },
        body: JSON.stringify({ code: "falha_interface", screen: "tarefas" }),
      }),
    );
  const a = await pedir("MARCADOR-CONTA-A");
  const b = await pedir("MARCADOR-CONTA-B");
  expect([a.status, b.status]).toEqual([202, 202]);
  expect(await a.json()).toEqual(await b.json());
  expect(registrar).toHaveBeenCalledTimes(2);
  expect(registrar.mock.calls[0]).toEqual(registrar.mock.calls[1]);
  expect(JSON.stringify(registrar.mock.calls)).not.toContain("MARCADOR-CONTA-");
});
