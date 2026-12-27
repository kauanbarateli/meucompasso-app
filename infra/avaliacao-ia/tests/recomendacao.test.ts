import { strict as assert } from "node:assert";
import { test } from "vitest";
import { linhasDaFolha, tabelaFinal } from "../conferencia.ts";
import { modelos } from "../custo.ts";
import { reunioes } from "../reunioes.ts";

/** Quantas tarefas cada modelo acerta em cada reunião; o resto do conjunto fica em zero. */
type Acertos = Record<string, Record<string, number>>;

async function recomendado(acertos: Acertos, erradas: Record<string, number> = {}) {
  const linhas = await linhasDaFolha(
    Object.keys(modelos).flatMap((modelo) =>
      reunioes.map((r) => ({
        modelo,
        reuniao: r.id,
        cortada: false,
        texto: JSON.stringify({
          tarefas: [
            ...r.tarefas.slice(0, acertos[modelo]?.[r.id] ?? 0),
            ...Array.from({ length: r.id === "longa" ? (erradas[modelo] ?? 0) : 0 }, (_, i) => ({
              titulo: `Errada ${i}`,
              trecho: "",
            })),
          ],
        }),
      })),
    ),
  );
  const marcas = new Map(
    linhas.map((l) => [l.id, l.titulo.startsWith("Errada") ? "errado" : "certo"]),
  );
  const tabela = tabelaFinal(linhas, marcas);
  assert.match(tabela, /23 tarefas.*confirmada em outro conjunto/);
  return tabela.match(/Recomendado: (\S+)/)?.[1];
}

const base = { curta: 1, longa: 5 };
const todos = (extra: Acertos) =>
  Object.fromEntries(Object.keys(modelos).map((m) => [m, extra[m] ?? base])) as Acertos;

test("até dois acertos a mais é empate, e vence o menor preço", async () => {
  const r = await recomendado(todos({ "claude-sonnet-5-6": { curta: 2, longa: 6 } }));
  assert.equal(r, "claude-haiku-5-5");
});

test("três acertos a mais de uma só reunião não pagam o modelo caro", async () => {
  const r = await recomendado(todos({ "claude-sonnet-5-6": { curta: 1, longa: 8 } }));
  assert.equal(r, "claude-haiku-5-5");
});

test("três acertos a mais de duas reuniões, sem mais erros, pagam o modelo caro", async () => {
  const r = await recomendado(todos({ "gpt-6.1-terra": { curta: 2, longa: 7 } }));
  assert.equal(r, "gpt-6.1-terra");
});

test("três a mais com mais erros não pagam", async () => {
  const r = await recomendado(todos({ "gpt-6.1-terra": { curta: 2, longa: 7 } }), {
    "gpt-6.1-terra": 1,
  });
  assert.equal(r, "claude-haiku-5-5");
});

test("com preço igual, vale quem acerta mais", async () => {
  assert.equal(await recomendado(todos({ "gpt-6-luna": { curta: 2, longa: 5 } })), "gpt-6-luna");
});
