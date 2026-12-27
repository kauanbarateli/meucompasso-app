import pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { GET as painel } from "../app/api/operacao/route.ts";
import { GET as vivo } from "../app/api/operacao/vivo/route.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("a sonda mostra apenas disponibilidade e a operação continua fechada", async () => {
  vi.stubEnv("BANCO_SERVICO_URL", "postgresql://localhost/teste");
  const consultar = vi.spyOn(pg.Pool.prototype, "query");
  consultar.mockImplementationOnce(async () => ({ rows: [] }) as never);
  consultar.mockImplementationOnce(async () => {
    throw new Error("MARCADOR");
  });
  const pedido = new Request("https://exemplo.invalid/api/operacao", {
    headers: { cookie: "sessao=MARCADOR" },
  });
  const saudavel = await vivo();
  expect(saudavel.status).toBe(204);
  expect(saudavel.headers.get("cache-control")).toBe("no-store");
  const indisponivel = await vivo();
  expect(indisponivel.status).toBe(503);
  expect(await indisponivel.text()).toBe("");
  expect(painel(pedido).status).toBe(404);
});
