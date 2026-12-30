import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { calcularReserva, liquidar, registrar } from "../limites.ts";

test("reserva depende de bytes e preços do modelo e recusa tamanho acima do limite", () => {
  assert.equal(
    calcularReserva({ modelo: "claude-sonnet-5-6", bytes: 1000, maxSaida: 100, limiteBytes: 2000 }),
    3000,
  );
  assert.throws(
    () =>
      calcularReserva({
        modelo: "claude-sonnet-5-6",
        bytes: 2001,
        maxSaida: 100,
        limiteBytes: 2000,
      }),
    /limite/,
  );
});

test("a liquidação substitui a reserva pelo gasto informado e preserva o teto", () => {
  const pasta = mkdtempSync(join(tmpdir(), "controle-ia-"));
  const caminho = join(pasta, "registro");
  try {
    assert.equal(registrar(caminho, 100, "primeira", 80), true);
    assert.equal(registrar(caminho, 100, "segunda", 30), false);
    liquidar(caminho, 100, "primeira", 20);
    assert.equal(registrar(caminho, 100, "segunda", 80), true);
    assert.throws(() => liquidar(caminho, 100, "primeira", 20), /liquidação/);
    assert.ok(!readFileSync(caminho, "utf8").includes("segredo"));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("tarifa muda com o modelo e a faixa de entrada", () => {
  assert.equal(
    calcularReserva({
      modelo: "claude-haiku-5-5",
      bytes: 100001,
      maxSaida: 100,
      limiteBytes: 200000,
    }),
    50251,
  );
  assert.equal(
    calcularReserva({ modelo: "gpt-6-luna", bytes: 1000, maxSaida: 100, limiteBytes: 2000 }),
    175,
  );
});

test("uso insuficiente preserva a reserva mesmo depois da resposta", async () => {
  const { custoInformado } = await import("../rodada.ts");
  assert.equal(
    custoInformado("gpt-6-luna", {
      texto: "{}",
      cortada: false,
      entrada: 10,
      saida: 5,
      detalhes: { input_tokens: 10, output_tokens: 5 },
    }),
    null,
  );
  assert.equal(
    custoInformado("claude-haiku-5-5", {
      texto: "{}",
      cortada: false,
      entrada: 10,
      saida: 5,
      detalhes: {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    }),
    4,
  );
});
