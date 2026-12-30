import { describe, expect, it, vi } from "vitest";
import { lerContaClickUp } from "../clickup/tarefas.ts";
import { criarTransporteClickUp, esperaDoLimite } from "../clickup/transporte.ts";

const AGORA = 1_800_000_000_000;
const CHAVE = "pk_1_SINTETICA_FALSA";
const pedido = (url = "https://api.clickup.com/api/v2/user", chave = CHAVE) =>
  new Request(url, { headers: { authorization: chave } });
const conta = () => Response.json({ user: { id: 1, username: "Conta sintética" } });

describe("transporte do ClickUp", () => {
  it("só fala com o endereço oficial, sem seguir redireção", async () => {
    const buscar = vi.fn(async (_: Request) => conta());
    const transportar = criarTransporteClickUp({ buscar });

    for (const url of ["http://api.clickup.com/x", "https://api.clickup.com.invalid/x"])
      await expect(transportar(pedido(url))).rejects.toThrow("Endereço não permitido.");
    expect(buscar).not.toHaveBeenCalled();

    expect((await transportar(pedido())).status).toBe(200);
    expect(buscar.mock.calls[0]?.[0].redirect).toBe("error");
  });

  it("recusa resposta acima do teto", async () => {
    const transportar = criarTransporteClickUp({
      buscar: async () => new Response("x".repeat(100)),
      tetoBytes: 10,
    });
    await expect(transportar(pedido())).rejects.toThrow("Resposta grande demais.");
  });

  it("lê o momento do limite em segundos ou milissegundos, com mínimo e teto", () => {
    expect(esperaDoLimite(String(AGORA / 1000 + 30), AGORA)).toBe(30);
    expect(esperaDoLimite(String(AGORA + 30_000), AGORA)).toBe(30);
    expect(esperaDoLimite("1", AGORA)).toBe(5);
    expect(esperaDoLimite(String(AGORA + 9_000_000), AGORA)).toBe(300);
    expect(esperaDoLimite(null, AGORA)).toBe(60);
  });

  it("entrega o limite do ClickUp como espera", async () => {
    const transportar = criarTransporteClickUp({
      agora: () => AGORA,
      buscar: async () =>
        new Response("texto do ClickUp", {
          status: 429,
          headers: { "x-ratelimit-reset": String(AGORA / 1000 + 42) },
        }),
    });
    expect(
      await lerContaClickUp({ acesso: CHAVE, sinal: AbortSignal.timeout(1000), transportar }),
    ).toEqual({ situacao: "limite", esperarSegundos: 42 });
  });

  it("o Retry-After do ClickUp também tem teto", async () => {
    const transportar = criarTransporteClickUp({
      buscar: async () => new Response(null, { status: 429, headers: { "retry-after": "86400" } }),
    });
    expect((await transportar(pedido())).headers.get("retry-after")).toBe("300");
  });

  it("não passa da cota por minuto de cada chave", async () => {
    let agora = AGORA;
    const buscar = vi.fn(async () => conta());
    const transportar = criarTransporteClickUp({ buscar, agora: () => agora });

    for (let i = 0; i < 90; i++) expect((await transportar(pedido())).status).toBe(200);
    const contido = await transportar(pedido());
    expect([contido.status, contido.headers.get("retry-after")]).toEqual([429, "60"]);
    expect(buscar).toHaveBeenCalledTimes(90);
    // Outra chave tem a cota dela.
    expect((await transportar(pedido(undefined, "pk_2_SINTETICA_FALSA"))).status).toBe(200);

    agora += 60_001;
    expect((await transportar(pedido())).status).toBe(200);
  });
});
