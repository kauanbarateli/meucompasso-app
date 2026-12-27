import { beforeEach, expect, it, vi } from "vitest";

const tratar = vi.fn<(pedido: Request) => Promise<Response>>();
vi.mock("../servidor/arquivos.ts", () => ({ apiDeArquivos: () => ({ tratar }) }));

beforeEach(() => {
  tratar.mockReset();
  tratar.mockImplementation(async () => new Response("resposta sintética", { status: 202 }));
});

it.each(["GET", "POST"] as const)("encaminha %s de arquivos à porta montada", async (metodo) => {
  const rota = await import("../app/api/v1/arquivos/[...caminho]/route.ts");
  const pedido = new Request("https://app.exemplo.invalid/api/v1/arquivos/exemplo", {
    method: metodo,
  });
  const resposta = await rota[metodo](pedido);
  expect(tratar).toHaveBeenCalledExactlyOnceWith(pedido);
  expect(resposta.status).toBe(202);
  expect(await resposta.text()).toBe("resposta sintética");
});
