import pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { GET as painel } from "../app/api/operacao/route.ts";
import { GET as vivo } from "../app/api/operacao/vivo/route.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("a sonda externa não consulta o banco, mesmo que esteja indisponível", async () => {
  vi.stubEnv("BANCO_SERVICO_URL", "postgresql://localhost/teste");
  const consultar = vi.spyOn(pg.Pool.prototype, "query").mockImplementation(() => {
    throw new Error("MARCADOR");
  });
  const pedido = new Request("https://exemplo.invalid/api/operacao", {
    headers: { cookie: "sessao=MARCADOR" },
  });
  for (let i = 0; i < 2; i++) {
    const resposta = await vivo();
    expect(resposta.status).toBe(204);
    expect(resposta.headers.get("cache-control")).toBe("no-store");
    expect(await resposta.text()).toBe("");
  }
  expect(consultar).not.toHaveBeenCalled();
  expect(painel(pedido).status).toBe(404);
});
