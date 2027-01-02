import { expect, it } from "vitest";
import { comFimAtual, motivoDaProposta, motivoDaRecusa } from "../lib/falhas-de-envio.ts";

it("explica a devolução da proposta sem confundi-la com uma confirmação", () => {
  expect(motivoDaProposta("rate_limited", false)).toBe("esperar");
  expect(motivoDaProposta("not_applied", false)).toBe("nao_feita");
  expect(motivoDaProposta("version_changed", false)).toBe("versao_mudou");
  expect(motivoDaProposta("not_applied", true)).toBe("conferindo");
  expect(motivoDaRecusa("no_permission")).toContain("não permite");
  expect(motivoDaRecusa("outro")).toContain("identificar");
});

it("inclui o fim atual quando só o início foi proposto e a origem mudou", () => {
  const inicio = { field: "start", before: "2026-03-16T13:00:00Z", after: "2026-03-16T14:00:00Z" };
  const fim = "2026-03-16T15:00:00Z";
  expect(comFimAtual([inicio], "version_changed", fim)).toEqual([
    inicio,
    { field: "end", before: fim, after: fim },
  ]);
  expect(comFimAtual([inicio], null, fim)).toEqual([inicio]);
  expect(comFimAtual([inicio], "version_changed", null)).toEqual([inicio]);
  const fimProposto = { field: "end", before: fim, after: "2026-03-16T16:00:00Z" };
  expect(comFimAtual([inicio, fimProposto], "version_changed", fim)).toEqual([inicio, fimProposto]);
});
