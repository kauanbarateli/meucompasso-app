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
