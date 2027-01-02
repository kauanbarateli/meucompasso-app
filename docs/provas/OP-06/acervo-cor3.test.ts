import assert from "node:assert/strict";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lerExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { guardarPonto, lerPonto, numeroDoUltimoPonto } from "../../../infra/recuperacao/ponto.ts";
import { abrirAcervo, LeituraTransitoriaDoAcervo } from "./acervo-simulado.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { abrirCopia, publicarCopia, reabrirPreparo } from "./copia-simulada.ts";
import { planejarExpurgo } from "./guarda-simulada.ts";

test("COR3 guarda a última cópia durante pausa e limpeza que falha, até abrir uma completa nova", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  a.irPara(31);
  const chaves = await a.acervo.listar();
  const pendente = await planejarExpurgo(a.op, async () => {
    throw new Error("Origem indisponível.");
  });
  assert.deepEqual(pendente.chaves, []);
  assert.equal(pendente.pendencias, 1);
  assert.match(JSON.stringify(pendente.avisos), /COMPLETA/);
  const guardadas = await a.acervo.listar();
  assert.ok(chaves.every((chave) => guardadas.includes(chave)));
  assert.equal((await abrirCopia({ ...a.op, pasta: join(a.raiz, "antiga") })).ponto.number, 1);
  const plano = await planejarExpurgo(a.op, async () => {
    await a.ponto([]);
    await publicarCopia(a.op);
  });
  assert.deepEqual(plano.removidos, [1]);
  assert.equal(plano.pendencias, 0);
  for (const chave of plano.chaves) a.acervo.perder(chave);
  assert.equal((await abrirCopia({ ...a.op, pasta: join(a.raiz, "nova") })).ponto.number, 2);
});

test("COR3 conserva a base vencida dos trechos até ter uma completa independente", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  for (const dia of [29, 30]) {
    a.irPara(dia);
    a.armazem.guardar(`trechos/t-${dia}`, Buffer.from(`Trecho ${dia}`));
    const anterior = numeroDoUltimoPonto(a.armazem) as number;
    await guardarPonto(
      a.armazem,
      {
        ...lerPonto(a.armazem, anterior),
        number: anterior + 1,
        covered_until: a.op.agora().toISOString(),
        segments: [`trechos/t-${dia}`],
      },
      anterior,
    );
    await publicarCopia(a.op);
  }
  assert.deepEqual((await planejarExpurgo(a.op)).chaves, []);
  const plano = await planejarExpurgo(a.op, async () => {
    await a.ponto([]);
    await publicarCopia(a.op);
  });
  assert.deepEqual(plano.removidos, [3, 2, 1]);
  for (const chave of plano.chaves) a.acervo.perder(chave);
  assert.equal((await abrirCopia({ ...a.op, pasta: join(a.raiz, "nova") })).ponto.number, 4);
});

test("COR3 relógio da máquina adiantado recusa expurgo e a exclusão registrada ainda volta", async (t) => {
  const a = await amostraDoAcervo(t);
  const sai = a.arquivo("excluido");
  await a.ponto([sai]);
  await publicarCopia(a.op);
  a.irPara(2);
  await a.excluir(sai);
  await publicarCopia(a.op);
  a.adiantarMaquinaPara(60);
  const plano = await planejarExpurgo(a.op);
  assert.deepEqual(plano.chaves, []);
  assert.equal(plano.pendencias, 1);
  assert.match(JSON.stringify(plano.avisos), /RELOGIO/);
  a.irPara(2);
  const voltou = await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") });
  assert.equal(lerExclusoes(voltou.armazem).eventos.length, 1);
});

async function perderBase(a: Awaited<ReturnType<typeof amostraDoAcervo>>) {
  const numero = numeroDoUltimoPonto(a.armazem);
  assert.ok(numero);
  const { indice } = await abrirAcervo(a.op);
  const base = indice.pontos[numero]?.base;
  assert.ok(base);
  const partes = indice.objetos[base]?.partes;
  assert.ok(partes?.length);
  for (const parte of partes) a.acervo.perder(parte);
  await rm(join(a.op.pasta, lerPonto(a.armazem, numero).full));
}

test("COR3 na semana de um ponto incompleto, a guarda conserva o bom mais próximo", async (t) => {
  const a = await amostraDoAcervo(t);
  for (const dia of [0, 3, 4, 12]) {
    a.irPara(dia);
    await a.ponto([]);
    await publicarCopia(a.op);
    if (dia === 4) await perderBase(a);
  }
  const plano = await planejarExpurgo(a.op);
  assert.ok(plano.removidos.includes(3));
  assert.ok(!plano.removidos.includes(2));
  for (const chave of plano.chaves) a.acervo.perder(chave);
  assert.equal(
    (await abrirCopia({ ...a.op, numero: 2, pasta: join(a.raiz, "antiga") })).ponto.number,
    2,
  );
});

test("COR3 busca o ponto íntegro mais próximo quando toda a semana está incompleta", async (t) => {
  const a = await amostraDoAcervo(t);
  for (const dia of [0, 8, 10, 14, 24]) {
    a.irPara(dia);
    await a.ponto([]);
    await publicarCopia(a.op);
    if (dia === 8) await perderBase(a);
  }
  const plano = await planejarExpurgo(a.op);
  assert.ok(plano.removidos.includes(2));
  assert.ok(!plano.removidos.includes(3));
  for (const chave of plano.chaves) a.acervo.perder(chave);
  const aberto = await abrirCopia({ ...a.op, numero: 3, pasta: join(a.raiz, "alternativa") });
  assert.equal(aberto.ponto.number, 3);
});
for (const sobrouTrava of [false, true]) {
  test(`COR3 reabre o preparo esvaziado ${sobrouTrava ? "com a trava" : "sem a trava"}`, async (t) => {
    const a = await amostraDoAcervo(t);
    const sai = a.arquivo("sai");
    await a.ponto([sai]);
    await a.excluir(sai);
    await publicarCopia(a.op);
    for (const nome of await readdir(a.op.pasta)) {
      if (sobrouTrava && nome === ".trava-exclusoes.sqlite") continue;
      await rm(join(a.op.pasta, nome), { recursive: true });
    }
    const reabertura = await reabrirPreparo(a.op);
    assert.equal(numeroDoUltimoPonto(reabertura.armazem), 1);
    assert.equal(lerExclusoes(reabertura.armazem).eventos.length, 1);
    assert.ok((await publicarCopia(a.op)).completo);
  });
}

for (const vias of [["b"], ["a", "b"]]) {
  test(`COR3 repara a lista danificada nas vias ${vias.join(" e ")}`, async (t) => {
    const a = await amostraDoAcervo(t);
    await a.ponto([]);
    await publicarCopia(a.op);
    const sai = a.arquivo("sai");
    await a.excluir(sai);
    await publicarCopia(a.op);
    for (const via of vias) {
      const chave = (await a.acervo.listar()).find((nome) =>
        nome.endsWith(`-x-000000000002-${via}`),
      );
      assert.ok(chave);
      a.acervo.perder(chave);
      await a.acervo.gravar({ chave, tamanho: 1, bytes: new Blob(["x"]).stream() });
    }
    assert.ok((await publicarCopia(a.op)).completo);
    const lista = await (await abrirAcervo(a.op)).ultimoRegistroDeExclusoes();
    assert.equal(lista?.rodada, 3);
    const voltou = await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") });
    assert.equal(lerExclusoes(voltou.armazem).eventos.length, 1);
  });
}

test("COR3 volta recusa quando as três chaves da última lista somem, com 0 de 1 exclusão", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  await a.excluir(a.arquivo("sai"));
  await publicarCopia(a.op);
  for (const chave of await a.acervo.listar()) {
    if (chave.includes("-x-000000000002-")) a.acervo.perder(chave);
  }
  await assert.rejects(abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") }), /0 de 1 exclus/);
});

test("COR3 recuar ao perder índice e testemunha avisa, antes de abrir ponto antigo", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  await a.ponto([]);
  await publicarCopia(a.op);
  for (const chave of await a.acervo.listar()) {
    if (/-[iw]-000000000002$/.test(chave)) a.acervo.perder(chave);
  }
  await assert.rejects(
    abrirCopia({ ...a.op, pasta: join(a.raiz, "sem-aceite") }),
    /índice mais novo/,
  );
  const abriu = await abrirCopia({
    ...a.op,
    aceitarIndiceAusente: true,
    pasta: join(a.raiz, "aceita"),
  });
  assert.equal(abriu.ponto.number, 1);
  assert.match(JSON.stringify(abriu.avisos), /INDICE_MAIS_NOVO_AUSENTE/);
});

test("COR3 falha transitória de leitura não condena um ponto antigo", async (t) => {
  const a = await amostraDoAcervo(t);
  const soNoAntigo = a.arquivo("so-no-antigo");
  await a.ponto([soNoAntigo]);
  await publicarCopia(a.op);
  await a.ponto([]);
  await publicarCopia(a.op);
  const { indice } = await abrirAcervo(a.op);
  const parte = Object.values(indice.objetos).find((objeto) => objeto.nome === soNoAntigo.object)
    ?.partes[0];
  assert.ok(parte);
  const ler = a.acervo.ler;
  let faltouRede = false;
  const falha = t.mock.method(a.acervo, "ler", (chave: string) => {
    if (chave === parte && !faltouRede) {
      faltouRede = true;
      throw new LeituraTransitoriaDoAcervo();
    }
    return ler(chave);
  });
  a.irPara(30);
  const rodada = await publicarCopia(a.op);
  falha.mock.restore();
  assert.ok(faltouRede);
  assert.match(JSON.stringify(rodada.avisos), /LEITURA_TRANSITORIA/);
  assert.equal(
    (await abrirCopia({ ...a.op, numero: 1, pasta: join(a.raiz, "antiga") })).ponto.number,
    1,
  );
});

test("COR3 preserva o registro que um ponto ainda usa se cair antes de reduzir o índice", async (t) => {
  const a = await amostraDoAcervo(t);
  const sai = a.arquivo("excluido");
  await a.ponto([sai]);
  await a.excluir(sai);
  await publicarCopia(a.op);
  a.irPara(1);
  await a.ponto([]);
  await publicarCopia(a.op);
  const cedo = await planejarExpurgo(a.op);
  assert.deepEqual(cedo.removidos, []);
  assert.equal((await (await abrirAcervo(a.op)).ultimoRegistroDeExclusoes())?.eventos.length, 1);

  a.irPara(32);
  await a.ponto([]);
  await publicarCopia(a.op);
  const gravar = a.acervo.gravar;
  const falha = t.mock.method(a.acervo, "gravar", (entrada: Parameters<typeof gravar>[0]) => {
    if (/-i-\d{12}$/.test(entrada.chave)) throw new Error("Caiu antes de publicar o índice.");
    return gravar(entrada);
  });
  await assert.rejects(planejarExpurgo(a.op), /Caiu antes de publicar o índice/);
  falha.mock.restore();
  const antiga = await abrirCopia({ ...a.op, numero: 1, pasta: join(a.raiz, "antiga") });
  assert.equal(lerExclusoes(antiga.armazem).eventos.length, 1);

  const plano = await planejarExpurgo(a.op);
  assert.deepEqual(plano.removidos, [2, 1]);
  for (const chave of plano.chaves) a.acervo.perder(chave);
  assert.equal((await (await abrirAcervo(a.op)).ultimoRegistroDeExclusoes())?.eventos.length, 0);
  a.irPara(0);
  await a.excluir(a.arquivo("exclusao-registra-tarde"));
  a.irPara(32);
  await publicarCopia(a.op);
  const atual = await abrirCopia({ ...a.op, pasta: join(a.raiz, "atual") });
  assert.equal(lerExclusoes(atual.armazem).eventos.length, 1);
});

test("COR3 distingue dano novo de dano antigo que o preparo não consegue repor", async (t) => {
  const a = await amostraDoAcervo(t);
  const antigo = a.arquivo("so-no-antigo");
  await a.ponto([antigo]);
  await publicarCopia(a.op);
  await a.ponto([]);
  await publicarCopia(a.op);
  const { indice } = await abrirAcervo(a.op);
  const parte = Object.values(indice.objetos).find((objeto) => objeto.nome === antigo.object)
    ?.partes[0];
  assert.ok(parte);
  a.acervo.perder(parte);
  await rm(join(a.op.pasta, antigo.object as string));
  a.irPara(1);
  assert.match(JSON.stringify((await publicarCopia(a.op)).avisos), /OBJETO_AUSENTE \(1\)/);
  a.irPara(2);
  assert.match(JSON.stringify((await publicarCopia(a.op)).avisos), /OBJETO_DANO_ANTIGO \(1\)/);
});
