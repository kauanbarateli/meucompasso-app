import { impressaoDoComando } from "@app/sync/protocolo";
import { expect, test } from "vitest";

const comando = (title: unknown) => ({ changes: { title } });
test.each([
  ["acentos compostos", comando({ next: "caf\u00e9" }), comando({ next: "cafe\u0301" })],
  ["acentos", comando({ next: "é" }), comando({ next: "e" })],
  ["espaço final", comando({ next: "a" }), comando({ next: "a " })],
  ["espaço inseparável", comando({ next: "a b" }), comando({ next: "a\u00a0b" })],
  ["quebra de linha", comando({ next: "a\nb" }), comando({ next: "a\r\nb" })],
  ["maiúscula", comando({ next: "A" }), comando({ next: "a" })],
  ["visto ausente", comando({ next: "a" }), comando({ seen: null, next: "a" })],
  ["campo ausente", { changes: {} }, { changes: { due_on: { next: null } } }],
  ["vazio e nulo", comando({ next: "" }), comando({ next: null })],
  ["número e texto", comando({ next: 1 }), comando({ next: "1" })],
  ["falso e nulo", comando({ next: false }), comando({ next: null })],
  [
    "valores em campos diferentes",
    { changes: { title: { next: "x" }, description: { next: "y" } } },
    { changes: { title: { next: "y" }, description: { next: "x" } } },
  ],
  ["aspas e barra", comando({ next: 'a","b' }), comando({ next: 'a\\",\\"b' })],
  ["substituto solto", comando({ next: "\ud800" }), comando({ next: "\ufffd" })],
  ["NaN e nulo", comando({ next: Number.NaN }), comando({ next: null })],
])("a comparação distingue %s", (_nome, a, b) => {
  expect(impressaoDoComando(a)).not.toBe(impressaoDoComando(b));
});

test("a comparação ignora a ordem das chaves e o visto indefinido ausente na rede", () => {
  expect(impressaoDoComando({ a: 1, b: { c: 2, d: 3 } })).toBe(
    impressaoDoComando({ b: { d: 3, c: 2 }, a: 1 }),
  );
  expect(impressaoDoComando(comando({ seen: undefined, next: "a" }))).toBe(
    impressaoDoComando(comando({ next: "a" })),
  );
});

test("não confunde uma marca de número inválido com texto literal", () => {
  expect(impressaoDoComando(comando({ next: Number.NaN }))).not.toBe(
    impressaoDoComando(comando({ next: "NaN" })),
  );
  expect(impressaoDoComando(comando({ next: Number.POSITIVE_INFINITY }))).not.toBe(
    impressaoDoComando(comando({ next: null })),
  );
});
