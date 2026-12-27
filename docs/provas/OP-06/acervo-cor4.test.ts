import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lerExclusoes, registrarExclusao } from "../../../infra/recuperacao/exclusoes.ts";
import { criarArmazenamentoS3 } from "../../../packages/conectores/armazenamento.ts";
import { abrirAcervo, DIA_MS, resumo } from "./acervo-simulado.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { abrirCopia, publicarCopia, reabrirPreparo } from "./copia-simulada.ts";
import { planejarExpurgo } from "./guarda-simulada.ts";

const MINUTO = 60_000 / DIA_MS;

for (const sentido of [-1, 1]) {
  for (const escala of [4 * MINUTO, 3]) {
    for (const relogio of ["máquina", "serviço", "armazenamento", "todos"] as const) {
      test(`COR4 ordem com ${relogio}, ${sentido < 0 ? "atraso" : "avanço"} de ${escala === 3 ? "3 dias" : "4 minutos"}`, async (t) => {
        const a = await amostraDoAcervo(t);
        const desvio = sentido * escala;
        const maquina = relogio === "máquina" || relogio === "todos" ? desvio : 0;
        const acervo = relogio === "armazenamento" || relogio === "todos" ? desvio : 0;
        const servico = relogio === "serviço" || relogio === "todos" ? desvio : 0;
        a.irPara(5 + acervo);
        a.adiantarMaquinaPara(5 + maquina);
        const saiu = a.arquivo("excluido");
        await a.ponto([saiu]);
        await publicarCopia(a.op);
        const dataDoServico = new Date(Date.UTC(2026, 11, 26) + (5 + MINUTO + servico) * DIA_MS);
        await registrarExclusao(
          a.armazem,
          {
            kind: "record",
            table: "stored_objects",
            id: saiu.object_id,
            owner_id: saiu.owner_id,
            version: saiu.object_version,
          },
          dataDoServico,
        );
        await publicarCopia(a.op);
        const plano = await planejarExpurgo(a.op);
        if (escala === 3 && maquina !== acervo) {
          assert.equal(plano.pendencias, 1);
          assert.match(JSON.stringify(plano.avisos), /EXPURGO_RELOGIO_DIVERGENTE/);
          assert.deepEqual(plano.chaves, []);
        } else assert.equal(plano.pendencias, 0);
        for (const k of plano.chaves) a.acervo.perder(k);
        const volta = await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") });
        assert.equal(lerExclusoes(volta.armazem).eventos.length, 1);
      });
    }
  }
}

test("COR4 guarda o banco com falta declarada e expurga o excluído no prazo", async (t) => {
  const a = await amostraDoAcervo(t);
  const falta = a.arquivo("sem-bytes");
  const saiu = a.arquivo("excluido");
  await a.ponto([saiu, falta]);
  await rm(join(a.op.pasta, falta.object as string));
  await publicarCopia(a.op);
  const bytes = await readFile(join(a.op.pasta, saiu.object as string));
  const parte = (await a.acervo.listar()).find((k) => k.endsWith(resumo(bytes)));
  assert.ok(parte);
  a.irPara(1);
  await a.excluir(saiu);
  for (const dia of [1, 7, 14, 21, 29, 30, 31]) {
    a.irPara(dia);
    await a.ponto([falta]);
    await publicarCopia(a.op);
    const plano = await planejarExpurgo(a.op);
    assert.equal(plano.pendencias, 0);
    assert.match(JSON.stringify(plano.avisos), /ARQUIVOS_SEM_BYTES/);
    for (const k of plano.chaves) a.acervo.perder(k);
  }
  assert.ok(!(await a.acervo.listar()).includes(parte));
  const volta = await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") });
  assert.deepEqual(volta.ponto.files_missing, [falta.key]);
  assert.match(JSON.stringify(volta.avisos), /ARQUIVOS_SEM_BYTES/);
  assert.equal(lerExclusoes(volta.armazem).eventos.length, 0);
  await rm(a.op.pasta, { recursive: true });
  await reabrirPreparo(a.op);
  await a.excluir(falta);
  await publicarCopia(a.op);
  const nova = await abrirCopia({ ...a.op, pasta: join(a.raiz, "nova") });
  assert.deepEqual(
    lerExclusoes(nova.armazem).exclusoes.map((e) => "id" in e && e.id),
    [falta.object_id],
  );
});

for (const status of [403, 503, 0]) {
  test(`COR4 leitura do objeto antigo com ${status || "rede indisponível"}`, async (t) => {
    const a = await amostraDoAcervo(t);
    const arquivo = a.arquivo("antigo");
    await a.ponto([arquivo]);
    await publicarCopia(a.op);
    await a.ponto([]);
    await publicarCopia(a.op);
    const { indice } = await abrirAcervo(a.op);
    const alvo = Object.values(indice.objetos).find(({ nome }) => nome === arquivo.object)
      ?.partes[0];
    assert.ok(alvo);
    await rm(join(a.op.pasta, arquivo.object as string));
    const adaptador = criarArmazenamentoS3({
      acesso: { accessKeyId: "sintetico", secretAccessKey: "sintetico" },
      origem: "https://s3.exemplo.invalid",
      regiao: "ensaio",
      bucket: "ensaio",
      agora: a.op.agora,
      async enviar() {
        if (!status) throw new TypeError("Rede indisponível.");
        return new Response(null, { status });
      },
    });
    const acervo = {
      ...a.acervo,
      ler: (chave: string) => (chave === alvo ? adaptador.ler(chave) : a.acervo.ler(chave)),
    };
    a.irPara(30);
    await a.ponto([]);
    const rodada = await publicarCopia({ ...a.op, acervo });
    assert.ok(rodada.completo);
    assert.match(
      JSON.stringify(rodada.avisos),
      status === 403 ? /OBJETO_ILEGIVEL/ : /LEITURA_TRANSITORIA/,
    );
    assert.equal((await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") })).ponto.number, 3);
  });
}

test("COR4 pendência de expurgo guarda o motivo e muda de tom após três dias", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  a.irPara(3);
  const primeira = await planejarExpurgo(a.op);
  assert.deepEqual(primeira.pendencia, {
    motivo: "EXPURGO_AGUARDA_COMPLETA",
    idadeMs: 0,
    urgente: false,
  });
  a.irPara(6);
  a.adiantarMaquinaPara(7);
  const depois = await planejarExpurgo(a.op);
  assert.deepEqual(depois.pendencia, {
    motivo: "EXPURGO_RELOGIO_DIVERGENTE",
    idadeMs: 3 * DIA_MS,
    urgente: true,
  });
  assert.match(JSON.stringify(depois.avisos), /EXPURGO_PENDENCIA_URGENTE/);
});

test("COR4 mede os bytes da limpeza diária e da leitura completa semanal", async (t) => {
  const a = await amostraDoAcervo(t);
  const arquivo = a.arquivo("amostra", randomBytes(2_500_000));
  await a.ponto([arquivo]);
  await publicarCopia(a.op);
  let bytes = 0;
  let dados = 0;
  const acervo = {
    ...a.acervo,
    async ler(chave: string) {
      const corpo = await a.acervo.ler(chave);
      return (
        corpo?.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(parte, controle) {
              bytes += parte.byteLength;
              if (chave.slice(65).startsWith("p-")) dados += parte.byteLength;
              controle.enqueue(parte);
            },
          }),
        ) ?? null
      );
    },
  };
  const rodar = async () => {
    bytes = 0;
    dados = 0;
    const plano = await planejarExpurgo({ ...a.op, acervo });
    assert.equal(plano.pendencias, 0);
    for (const chave of plano.chaves) a.acervo.perder(chave);
    return { bytes, dados };
  };
  const primeira = await rodar();
  a.irPara(1);
  const diaria = await rodar();
  a.irPara(7);
  await a.ponto([arquivo]);
  await publicarCopia(a.op);
  const semanal = await rodar();
  assert.ok(primeira.dados > 0);
  assert.equal(diaria.dados, 0);
  assert.ok(semanal.dados > 0);
  t.diagnostic(JSON.stringify({ primeira, diaria, semanal }));
});

test("COR4 confere o substituto antes de abrir mão do último ponto lido inteiro", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  assert.equal((await planejarExpurgo(a.op)).pendencias, 0);
  await a.ponto([]);
  await publicarCopia(a.op);
  const { indice } = await abrirAcervo(a.op);
  const base = indice.pontos[2]?.base;
  assert.ok(base);
  const parte = indice.objetos[base]?.partes[0];
  assert.ok(parte);
  a.acervo.perder(parte);
  await a.acervo.gravar({ chave: parte, tamanho: 1, bytes: new Blob(["x"]).stream() });
  const plano = await planejarExpurgo(a.op);
  assert.deepEqual(plano.removidos, [2]);
  for (const chave of plano.chaves) a.acervo.perder(chave);
  assert.equal((await abrirCopia({ ...a.op, pasta: join(a.raiz, "volta") })).ponto.number, 1);
});
