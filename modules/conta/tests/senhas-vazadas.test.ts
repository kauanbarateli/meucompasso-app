import { expect, it } from "vitest";
import { SENHAS_VAZADAS } from "../lib/senhas-vazadas.ts";

it("a lista traz as senhas comuns, todas em minúsculas e do tamanho que a regra aceita", () => {
  for (const senha of ["password", "12345678", "qwertyuiop", "iloveyou"]) {
    expect(SENHAS_VAZADAS.has(senha)).toBe(true);
  }
  expect(SENHAS_VAZADAS.size).toBeGreaterThan(17_000);
  expect([...SENHAS_VAZADAS].filter((s) => s !== s.toLowerCase() || [...s].length < 8)).toEqual([]);
});
