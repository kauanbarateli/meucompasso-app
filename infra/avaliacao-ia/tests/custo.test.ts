import { strict as assert } from "node:assert";
import { test } from "vitest";
import { projetar } from "../custo.ts";

test("projeta reunião e 800 reuniões para premissas informadas", () => {
  const p = projetar({
    entrada: 12000,
    saida: 1000,
    precoEntrada: 2,
    precoSaida: 10,
    pessoas: 100,
    reunioesPorPessoa: 8,
  });
  assert.equal(p.porReuniao, 0.034);
  assert.equal(p.total, 27.2);
});

test("conta tokens pela média da documentação, ficando com a maior", async () => {
  const { estimarTokens } = await import("../custo.ts");
  // 1 milhão de tokens: cerca de 555 mil palavras ou 2,5 milhões de caracteres.
  assert.equal(estimarTokens("a".repeat(2500)), 1000);
  assert.equal(estimarTokens("a ".repeat(555).trim()), 1000);
});

test("projeta a longa com e sem a saída toda, onde o raciocínio entra", async () => {
  const { estimarTokens, premissas, projetarModelo } = await import("../custo.ts");
  const { reunioes } = await import("../reunioes.ts");
  const longa = reunioes.find((r) => r.id === "longa");
  assert.equal(premissas.entrada, estimarTokens(longa?.transcricao ?? ""));
  const p = projetarModelo("claude-sonnet-5-6", { entrada: 16_000, saidaMaxima: 25_000 });
  assert.equal(p.semRaciocinio.porReuniao, 0.042);
  assert.equal(p.comSaidaCheia.porReuniao, 0.282);
  assert.equal(p.comSaidaCheia.total, 225.6);
});

test("o cache automático da OpenAI vai desligado, e o uso sem cache é cobrado", async () => {
  const { preparar } = await import("../adaptadores.ts");
  const { custoInformado } = await import("../rodada.ts");
  const pedido = preparar({
    fornecedor: "openai",
    modelo: "gpt-6-luna",
    texto: "x",
    chave: "falsa",
    maxSaida: 10,
  });
  assert.deepEqual(JSON.parse(pedido.corpo).prompt_cache_options, { mode: "explicit" });
  assert.equal(
    custoInformado("gpt-6-luna", {
      texto: "{}",
      cortada: false,
      entrada: 1000,
      saida: 100,
      detalhes: {
        input_tokens: 1000,
        output_tokens: 100,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
      },
    }),
    150,
  );
});
