import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lerExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { criarArmazenamentoSimulado } from "../../../infra/recuperacao/simulado.ts";

import { resumo } from "./acervo-simulado.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { abrirCopia, publicarCopia } from "./copia-simulada.ts";

test("repara a parte com o preparo íntegro e mantém a lista de exclusões publicável", async (t) => {
  const a = await amostraDoAcervo(t);
  const fica = a.arquivo("fica");
  const sai = a.arquivo("sai");
  await a.ponto([fica, sai]);
  await publicarCopia(a.op);
  const arquivo = join(a.op.pasta, fica.object as string);
  const digest = resumo(await readFile(arquivo));
  const chave = (await a.acervo.listar()).find((k) => k.endsWith(digest));
  assert.ok(chave);
  a.acervo.perder(chave);
  const dano = new Uint8Array([1, 2, 3]);
  await a.acervo.gravar({ chave, tamanho: dano.length, bytes: new Blob([dano]).stream() });
  a.irPara(30);
  await a.excluir(sai);

  const reparo = await publicarCopia(a.op);
  assert.ok(reparo.completo);
  assert.deepEqual(reparo.auditoria, [{ codigo: "OBJETO_ILEGIVEL", contagem: 1 }]);
  assert.ok((await a.acervo.listar()).some((k) => k.startsWith(`${chave}-r-`)));
  const volta = await abrirCopia({ ...a.op, pasta: join(a.raiz, "oficina") });
  assert.equal(volta.armazem.ler(fica.object as string).toString(), "fica");
  assert.deepEqual(
    lerExclusoes(volta.armazem).exclusoes.map((e) => "id" in e && e.id),
    [sai.object_id],
  );

  for (const k of await a.acervo.listar()) if (k.startsWith(chave)) a.acervo.perder(k);
  await rm(arquivo);
  const semPreparo = await publicarCopia(a.op);
  assert.ok(!semPreparo.completo);
  assert.ok(semPreparo.precisaCompleta);
  assert.deepEqual(semPreparo.auditoria, [{ codigo: "OBJETO_AUSENTE", contagem: 1 }]);
  await assert.rejects(abrirCopia({ ...a.op, pasta: join(a.raiz, "incompleta") }), /incompleto/);
  await a.ponto([]);
  assert.ok((await publicarCopia(a.op)).completo);
  assert.equal((await abrirCopia({ ...a.op, pasta: join(a.raiz, "nova") })).ponto.number, 2);
});

for (const modo of ["estragado", "apagado"]) {
  test(`índice mais novo ${modo}: avisa e recupera as exclusões atuais`, async (t) => {
    const a = await amostraDoAcervo(t);
    const sai = a.arquivo("sai");
    await a.ponto([sai]);
    await publicarCopia(a.op);
    await a.ponto([sai]);
    await publicarCopia(a.op);
    await a.excluir(sai);
    await publicarCopia(a.op);
    await rm(a.op.pasta, { recursive: true });
    const indice = (await a.acervo.listar()).filter((chave) => /-i-\d{12}$/.test(chave)).at(-1);
    assert.ok(indice);
    a.acervo.perder(indice);
    if (modo === "estragado") {
      await a.acervo.gravar({ chave: indice, tamanho: 1, bytes: new Blob(["x"]).stream() });
    } else {
      await assert.rejects(abrirCopia(a.op), /Falta o índice mais novo.*aceitarIndiceAusente/);
    }
    const aberto = await abrirCopia({ ...a.op, aceitarIndiceAusente: modo === "apagado" });
    assert.equal(aberto.ponto.number, 1);
    assert.match(aberto.avisos.join(" "), /INDICE_ILEGIVEL|INDICE_MAIS_NOVO_AUSENTE/);
    assert.deepEqual(
      lerExclusoes(aberto.armazem).exclusoes.map((e) => "id" in e && e.id),
      [sai.object_id],
    );
  });
}

test("ordena as rodadas pela sequência mesmo com um relógio adiantado", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  a.irPara(35);
  assert.ok((await publicarCopia(a.op)).completo);
  a.irPara(1);
  await a.ponto([]);
  assert.ok((await publicarCopia(a.op)).completo);
  const aberto = await abrirCopia({ ...a.op, pasta: join(a.raiz, "oficina") });
  assert.equal(aberto.ponto.number, 2);
});

test("uma cópia de exclusões truncada antes da confirmação permite retomar a lista", async (t) => {
  const a = await amostraDoAcervo(t);
  const sai = a.arquivo("a-excluir");
  await a.ponto([sai]);
  await publicarCopia(a.op);
  await a.excluir(sai);
  const gravar = a.acervo.gravar;
  const falha = t.mock.method(a.acervo, "gravar", (entrada: Parameters<typeof gravar>[0]) =>
    entrada.chave.endsWith("-x-000000000002-a")
      ? gravar({ chave: entrada.chave, tamanho: 1, bytes: new Blob(["x"]).stream() })
      : gravar(entrada),
  );
  await assert.rejects(publicarCopia(a.op), /gravação diverge/);
  falha.mock.restore();
  const antes = await abrirCopia({ ...a.op, pasta: join(a.raiz, "antes-da-retomada") });
  assert.equal(lerExclusoes(antes.armazem).eventos.length, 0);
  assert.match(antes.avisos.join(" "), /EXCLUSOES_SEM_CONFIRMACAO/);
  await publicarCopia(a.op);
  const depois = await abrirCopia({ ...a.op, pasta: join(a.raiz, "depois-da-retomada") });
  assert.deepEqual(
    lerExclusoes(depois.armazem).exclusoes.map((e) => "id" in e && e.id),
    [sai.object_id],
  );
});

test("interrompe antes e depois de cada operação e nunca abre um ponto pela metade", async (t) => {
  const a = await amostraDoAcervo(t);
  const arquivo = a.arquivo("amostra");
  await a.ponto([arquivo]);
  await a.excluir(arquivo);

  function falhas(alvo: number, modo: "antes" | "depois") {
    const acervo = criarArmazenamentoSimulado();
    let passo = 0;
    async function executar<T>(acao: () => Promise<T>) {
      const atual = passo++;
      if (atual === alvo && modo === "antes") throw new Error("Interrupção sintética.");
      const valor = await acao();
      if (atual === alvo && modo === "depois") throw new Error("Interrupção sintética.");
      return valor;
    }
    return {
      acervo: {
        listarObjetos: () => executar(acervo.listarObjetos),
        ler: (chave: string) => executar(() => acervo.ler(chave)),
        gravar: (entrada: Parameters<typeof acervo.gravar>[0]) =>
          executar(() => acervo.gravar(entrada)),
      },
      desarmar: () => {
        alvo = -1;
      },
      passos: () => passo,
    };
  }

  const limpa = falhas(-1, "antes");
  await publicarCopia({ ...a.op, acervo: limpa.acervo });
  let casos = 0;
  for (const modo of ["antes", "depois"] as const) {
    for (let passo = 0; passo < limpa.passos(); passo += 1) {
      const falha = falhas(passo, modo);
      const op = { ...a.op, acervo: falha.acervo };
      await assert.rejects(publicarCopia(op), /Interrupção sintética/);
      falha.desarmar();
      try {
        const aberta = await abrirCopia({ ...op, pasta: join(a.raiz, `antes-${casos}`) });
        assert.equal(aberta.armazem.ler(arquivo.object as string).toString(), "amostra");
        assert.equal(lerExclusoes(aberta.armazem).eventos.length, 1);
      } catch (erro) {
        assert.match(String(erro), /Ausente no acervo/);
      }
      assert.ok((await publicarCopia(op)).completo);
      const aberta = await abrirCopia({ ...op, pasta: join(a.raiz, `depois-${casos}`) });
      assert.equal(aberta.armazem.ler(arquivo.object as string).toString(), "amostra");
      assert.equal(lerExclusoes(aberta.armazem).eventos.length, 1);
      casos += 1;
    }
  }
  t.diagnostic(`${casos} interrupções antes e depois de operações do acervo.`);
});
