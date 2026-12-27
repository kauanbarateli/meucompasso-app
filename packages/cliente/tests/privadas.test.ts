import { expect, it, vi } from "vitest";
import { criarOperacoesPrivadasHttp } from "../privadas.ts";

it("envia a operação privada por POST e mantém a entrada no corpo", async () => {
  const buscar = vi.fn(async () => Response.json({ data: { resposta: "sintética" } }));
  const porta = criarOperacoesPrivadasHttp("conta-sintetica", buscar as typeof fetch);
  expect(await porta.executar("abrirSintetico", { prova: "marcador-sintetico" })).toEqual({
    data: { resposta: "sintética" },
  });
  const [url, opcoes] = buscar.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/v1/privadas/abrirSintetico");
  expect(url).not.toContain("marcador-sintetico");
  expect(opcoes.method).toBe("POST");
  expect(JSON.parse(String(opcoes.body))).toEqual({ prova: "marcador-sintetico" });
  expect(opcoes.headers).toMatchObject({ "x-app-account": "conta-sintetica" });
});

it("entrega o passe da resposta sem colocá-lo na URL", async () => {
  const buscar = vi.fn(async () =>
    Response.json({ data: { aberta: true }, authorization: "passe-sintetico" }),
  );
  const porta = criarOperacoesPrivadasHttp("conta-sintetica", buscar as typeof fetch);
  expect(await porta.executar("abrirSintetico", { proof: "prova-sintetica" })).toEqual({
    data: { aberta: true },
    authorization: "passe-sintetico",
  });
  expect(String((buscar.mock.calls[0] as unknown as [string])[0])).not.toContain("passe-sintetico");
});
