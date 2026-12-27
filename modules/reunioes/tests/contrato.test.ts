import { describe, expect, it } from "vitest";
import casos from "../../../contracts/timbro/v1/casos.json" with { type: "json" };
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { validarAutorizacao, validarTranscricao } from "../contrato.ts";

describe("mensagens sintéticas v1", () => {
  it.each(casos)("$name", ({ kind, body, code }) => {
    const resposta = kind === "transcript" ? validarTranscricao(body) : validarAutorizacao(body);
    expect(resposta).toEqual(code ? { code } : { dados: body });
  });

  it.each([
    { gaps: [{ startMs: 5500, endMs: 5400, kind: "missing" }] },
    { gaps: [{ startMs: 14_900, endMs: 15_001, kind: "missing" }] },
    {
      gaps: [
        { startMs: 4500, endMs: 4800, kind: "missing" },
        { startMs: 4400, endMs: 4600, kind: "interrupted" },
      ],
    },
  ])("usa um código estável para lacuna inconsistente", ({ gaps }) => {
    expect(validarTranscricao({ ...exemplo, gaps })).toEqual({ code: "lacuna_invalida" });
  });
});

it.each([
  { campo: "speakers", tamanho: 513, item: exemplo.speakers[0] },
  { campo: "utterances", tamanho: 36_001, item: exemplo.utterances[0] },
  { campo: "gaps", tamanho: 3_601, item: exemplo.gaps[0] },
])("recusa a lista $campo acima do teto antes de validar os itens", ({ campo, tamanho, item }) => {
  const lista = Array.from({ length: tamanho }, () => item);
  expect(validarTranscricao({ ...exemplo, [campo]: lista })).toEqual({ code: "lista_grande" });
});

it("recusa mais marcas do que o vocabulário permite", () => {
  const fala = {
    ...exemplo.utterances[0],
    flags: ["inaudible", "overlap", "uncertainVoice", "overlap"],
  };
  expect(validarTranscricao({ ...exemplo, utterances: [fala] })).toEqual({ code: "lista_grande" });
});

it("documenta que uma conta suspensa interrompe os envios", async () => {
  const contrato = (
    await import("../../../contracts/timbro/v1/openapi.json", { with: { type: "json" } })
  ).default;
  expect(contrato.components.schemas.Problem.properties.code.description).toContain(
    "conta_suspensa",
  );
});
