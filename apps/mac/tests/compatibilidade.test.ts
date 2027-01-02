/** O pacote do Mac no WebKit mais antigo que o app aceita. */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";

const original = Map.groupBy;

describe("sem o que o Safari 16.4 não tem", () => {
  afterAll(() => {
    Map.groupBy = original;
  });

  it("a entrada do pacote carrega o complemento antes de tudo", () => {
    const entrada = readFileSync(new URL("../pacote/principal.tsx", import.meta.url), "utf8");
    expect(entrada.match(/^import .*$/m)?.[0]).toBe('import "./compatibilidade.ts";');
  });

  it("agrupa como o `Map.groupBy` do motor novo, na mesma ordem", async () => {
    const itens = ["b1", "a1", "b2", "c1", "a2"];
    const chaveDe = (item: string, indice: number) => `${item[0]}${indice > 3 ? "!" : ""}`;
    const esperado = [...original(itens, chaveDe)];
    Reflect.deleteProperty(Map, "groupBy");

    await import("../pacote/compatibilidade.ts");

    expect(Map.groupBy).not.toBe(original);
    expect([...Map.groupBy(new Set(itens), chaveDe)]).toEqual(esperado);
  });
});
