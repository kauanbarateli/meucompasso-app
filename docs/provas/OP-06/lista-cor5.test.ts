import assert from "node:assert/strict";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lerExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { abrirCopia, publicarCopia } from "./copia-simulada.ts";

test("COR5 preserva exclusões dos dois preparos quando as listas divergem", async (t) => {
  const a = await amostraDoAcervo(t);
  const x = a.arquivo("x");
  const y = a.arquivo("y");
  await a.ponto([x, y]);
  await publicarCopia(a.op);
  const anterior = join(a.raiz, "preparo-antigo");
  await cp(a.op.pasta, anterior, { recursive: true });
  await a.excluir(x);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  await rm(a.op.pasta, { recursive: true });
  await cp(anterior, a.op.pasta, { recursive: true });
  await a.excluir(y);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  const volta = await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") });
  assert.deepEqual(
    new Set(lerExclusoes(volta.armazem).exclusoes.map((e) => "id" in e && e.id)),
    new Set([x.object_id, y.object_id]),
  );
});
