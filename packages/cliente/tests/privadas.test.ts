import { expect, it, vi } from "vitest";
import { criarOperacoesPrivadasHttp } from "../privadas.ts";

it("envia a operação privada por POST e mantém a entrada no corpo", async () => {
  const buscar = vi.fn(async () => Response.json({ data: { resposta: "sintética" } }));
  const porta = criarOperacoesPrivadasHttp("conta-sintetica", buscar as typeof fetch);
  expect(await porta.executar("abrirSintetico", { prova: "marcador-sintetico" })).toEqual({
    resposta: "sintética",
  });
  const [url, opcoes] = buscar.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/v1/privadas/abrirSintetico");
  expect(url).not.toContain("marcador-sintetico");
  expect(opcoes.method).toBe("POST");
  expect(JSON.parse(String(opcoes.body))).toEqual({ prova: "marcador-sintetico" });
  expect(opcoes.headers).toMatchObject({ "x-app-account": "conta-sintetica" });
});
