import assert from "node:assert/strict";
import { test } from "node:test";
import { guardarPonto, lerPonto } from "../../../infra/recuperacao/ponto.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { publicarCopia, reabrirPreparo } from "./copia-simulada.ts";

test("COR5 pede nova completa quando o trecho usa uma base cuja publicação caiu", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  await a.ponto([]); // a publicação desta completa cai
  const anterior = lerPonto(a.armazem, 2);
  a.armazem.guardar("trechos/sintetico", Buffer.from("trecho"));
  await guardarPonto(a.armazem, {
    ...anterior,
    number: 3,
    segments: ["trechos/sintetico"],
  }, 2);
  assert.equal((await reabrirPreparo(a.op)).completa, true);
});
