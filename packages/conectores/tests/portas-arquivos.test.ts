import { expect, it } from "vitest";

it("expõe armazenamento e simulador pelas portas dos conectores", async () => {
  const armazenamento = await import("@app/conectores/armazenamento");
  const simulador = await import("@app/conectores/simulador-armazenamento");
  expect(armazenamento.criarArmazenamentoS3).toBeTypeOf("function");
  expect(simulador.criarSimuladorS3).toBeTypeOf("function");
});
