import pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { GET as painel } from "../app/api/operacao/route.ts";
import { GET as vivo } from "../app/api/operacao/vivo/route.ts";

afterEach(() => vi.restoreAllMocks());

it("sonda externa e endereço fechado de operação não abrem conexão", async () => {
  const conectar = vi.spyOn(pg.Pool.prototype, "connect");
  const pedido = new Request("https://exemplo.invalid/api/operacao", {
    headers: { cookie: "sessao=MARCADOR" },
  });
  expect(vivo().status).toBe(204);
  expect(vivo().headers.get("cache-control")).toBe("no-store");
  expect(painel(pedido).status).toBe(404);
  expect(conectar).not.toHaveBeenCalled();
});
