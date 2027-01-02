import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lerExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { guardarPonto, lerPonto } from "../../../infra/recuperacao/ponto.ts";
import { abrirAcervo, resumo } from "./acervo-simulado.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { abrirCopia, publicarCopia } from "./copia-simulada.ts";
import { planejarExpurgo } from "./guarda-simulada.ts";

test("guarda quarenta dias, expurga os bytes e o evento vencidos e abre todo ponto guardado", async (t) => {
  const a = await amostraDoAcervo(t);
  const sai = a.arquivo("a-excluir");
  const fica = a.arquivo("compartilhado-entre-pontos");
  await a.ponto([sai, fica]);
  await publicarCopia(a.op);
  const resumoExcluido = resumo(await readFile(join(a.op.pasta, sai.object as string)));
  const chaveExcluida = (await a.acervo.listar()).find((chave) => chave.endsWith(resumoExcluido));
  assert.ok(chaveExcluida);
  a.irPara(1);
  await a.excluir(sai);
  for (let dia = 1; dia <= 40; dia += 1) {
    a.irPara(dia);
    await a.ponto([fica]);
    await publicarCopia(a.op);
    const plano = await planejarExpurgo(a.op);
    for (const chave of plano.chaves) a.acervo.perder(chave);
    const chaves = await a.acervo.listar();
    if (dia === 1) assert.ok(chaves.includes(chaveExcluida));
    if (dia >= 32) assert.ok(!chaves.includes(chaveExcluida));
    if (dia === 32 || dia === 40) {
      const remoto = await abrirAcervo(a.op);
      assert.deepEqual((await remoto.ultimoRegistroDeExclusoes())?.eventos, []);
      const guardados = Object.keys(remoto.indice.pontos).map(Number);
      assert.ok(guardados.length >= 9 && guardados.length <= 11);
      for (const numero of guardados) {
        const aberto = await abrirCopia({
          ...a.op,
          numero,
          pasta: join(a.raiz, `dia-${dia}-ponto-${numero}`),
        });
        assert.deepEqual(lerExclusoes(aberto.armazem).eventos, []);
        assert.equal(
          aberto.armazem.ler(fica.object as string).toString(),
          "compartilhado-entre-pontos",
        );
      }
    }
  }
});

test("um trecho recente deixa a guarda junto da base que já venceu", async (t) => {
  const a = await amostraDoAcervo(t);
  const sai = a.arquivo("do-ponto-antigo");
  await a.ponto([sai]);
  await publicarCopia(a.op);
  const primeiro = lerPonto(a.armazem, 1);
  const digest = resumo(await readFile(join(a.op.pasta, primeiro.full)));
  a.irPara(1);
  await a.excluir(sai);
  a.irPara(15);
  a.armazem.guardar("trechos/novo", Buffer.from("Trecho recente"));
  await guardarPonto(
    a.armazem,
    {
      ...primeiro,
      number: 2,
      covered_until: a.op.agora().toISOString(),
      files: [],
      segments: ["trechos/novo"],
    },
    1,
  );
  await publicarCopia(a.op);

  a.irPara(32);
  await a.ponto([]);
  await publicarCopia(a.op);
  const plano = await planejarExpurgo(a.op);
  assert.deepEqual(plano.removidos, [2, 1]);
  assert.ok(plano.chaves.some((chave) => chave.endsWith(digest)));
  for (const chave of plano.chaves) a.acervo.perder(chave);
  const aberto = await abrirCopia({ ...a.op, pasta: join(a.raiz, "oficina") });
  assert.equal(aberto.ponto.number, 3);
  assert.deepEqual(lerExclusoes(aberto.armazem).eventos, []);
});
