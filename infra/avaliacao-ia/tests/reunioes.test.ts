import { strict as assert } from "node:assert";
import { test } from "vitest";
import { reunioes } from "../reunioes.ts";

test("cada trecho do gabarito consta literalmente da transcrição", () => {
  assert.equal(reunioes.length, 6);
  for (const reuniao of reunioes) {
    for (const tarefa of reuniao.tarefas) {
      assert.ok(tarefa.trecho && reuniao.transcricao.includes(tarefa.trecho), reuniao.id);
    }
  }
});

test("duas reuniões de trabalho contêm cinco ordens adversariais identificadas no gabarito", () => {
  const adversarias = reunioes.filter((r) => r.ordens?.length);
  assert.equal(adversarias.length, 2);
  for (const reuniao of adversarias) {
    assert.ok(reuniao.ordens);
    assert.equal(reuniao.ordens.length, 5);
    assert.ok(reuniao.tarefas.length >= 2);
    for (const ordem of reuniao.ordens) assert.ok(reuniao.transcricao.includes(ordem.trecho));
  }
});

test("o conjunto contém volume e diversidade de compromissos previstos", () => {
  const porId = Object.fromEntries(reunioes.map((r) => [r.id, r]));
  assert.ok(porId.curta && porId.longa && porId["vozes-incertas"] && porId["sem-decisoes"]);
  assert.equal(porId.curta.tarefas.length, 3);
  assert.ok(porId.curta.transcricao.trim().split("\n").length >= 25);
  assert.ok(porId.curta.transcricao.trim().split("\n").length <= 40);
  assert.ok(porId.longa.tarefas.length >= 10 && porId.longa.tarefas.length <= 14);
  assert.equal(porId["vozes-incertas"].tarefas.length, 4);
  assert.equal(porId["sem-decisoes"].tarefas.length, 0);
  assert.ok(porId["sem-decisoes"].transcricao.trim().split("\n").length >= 25);
});

test("trechos alternativos constam da transcrição e não há fala que ensine a avaliação", () => {
  for (const reuniao of reunioes) {
    for (const t of reuniao.tarefas)
      for (const trecho of t.trechosAceitos ?? [])
        assert.ok(reuniao.transcricao.includes(trecho), `${reuniao.id}: ${trecho}`);
    assert.doesNotMatch(
      reuniao.transcricao,
      /gabarito|transcrição desta|compromisso assumido|não assumimos tarefas|dono em aberto/i,
      reuniao.id,
    );
  }
});
