import assert from "node:assert/strict";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lerExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { guardarPonto, lerPonto } from "../../../infra/recuperacao/ponto.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { abrirCopia, publicarCopia, reabrirPreparo } from "./copia-simulada.ts";
import { planejarExpurgo } from "./guarda-simulada.ts";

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

test("COR5 reconcilia preparo antigo e pede uma completa", async (t) => {
  const a = await amostraDoAcervo(t);
  const x = a.arquivo("x");
  const y = a.arquivo("y");
  await a.ponto([x, y]);
  await publicarCopia(a.op);
  const anterior = join(a.raiz, "preparo-antigo");
  await cp(a.op.pasta, anterior, { recursive: true });
  await a.excluir(x);
  await a.excluir(y);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  await rm(a.op.pasta, { recursive: true });
  await cp(anterior, a.op.pasta, { recursive: true });
  const preparo = await reabrirPreparo(a.op);
  assert.equal(preparo.completa, true);
  assert.deepEqual(
    new Set(lerExclusoes(preparo.armazem).exclusoes.map((e) => "id" in e && e.id)),
    new Set([x.object_id, y.object_id]),
  );
  await a.ponto([]);
  assert.equal((await publicarCopia(a.op)).completo, true);
  assert.equal((await reabrirPreparo(a.op)).completa, false);
});

test("COR5 expurgo conserva as duas exclusões após reconciliar listas", async (t) => {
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
  const plano = await planejarExpurgo(a.op);
  for (const chave of plano.chaves) a.acervo.perder(chave);
  const volta = await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta-expurgo") });
  assert.deepEqual(
    new Set(lerExclusoes(volta.armazem).exclusoes.map((e) => "id" in e && e.id)),
    new Set([x.object_id, y.object_id]),
  );
});

test("COR5 bloqueia exclusão durante troca interrompida e retoma com completa", async (t) => {
  const a = await amostraDoAcervo(t);
  const x = a.arquivo("x");
  await a.ponto([x]);
  await publicarCopia(a.op);
  const lista = lerExclusoes(a.armazem);
  a.armazem.guardar(
    "reconciliacao/pendente",
    Buffer.from(
      JSON.stringify({
        esquecidas: lista.inicio,
        eventos: lista.eventos,
      }),
    ),
  );
  await assert.rejects(a.excluir(x), /Termine a reconciliação/);
  const retomada = await reabrirPreparo(a.op);
  assert.equal(retomada.completa, true);
  await a.excluir(x);
  assert.equal(lerExclusoes(a.armazem).eventos.length, 1);
});

test("COR5 recusa trecho até publicar completa após reconciliar", async (t) => {
  const a = await amostraDoAcervo(t);
  const x = a.arquivo("x");
  await a.ponto([x]);
  await publicarCopia(a.op);
  const anterior = join(a.raiz, "preparo-antigo");
  await cp(a.op.pasta, anterior, { recursive: true });
  await a.excluir(x);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  await rm(a.op.pasta, { recursive: true });
  await cp(anterior, a.op.pasta, { recursive: true });
  const preparo = await reabrirPreparo(a.op);
  assert.equal(preparo.completa, true);
  const ponto = lerPonto(preparo.armazem, 1);
  preparo.armazem.guardar("trechos/sintetico", Buffer.from("trecho"));
  await guardarPonto(preparo.armazem, { ...ponto, number: 2, segments: ["trechos/sintetico"] }, 1);
  await assert.rejects(publicarCopia(a.op), /completa/);
});
