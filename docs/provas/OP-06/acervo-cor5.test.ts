import assert from "node:assert/strict";
import { test } from "node:test";
import { ErroDeLeitura } from "../../../packages/conectores/armazenamento.ts";
import { abrirAcervo } from "./acervo-simulado.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { publicarCopia } from "./copia-simulada.ts";

test("COR5 recusa a rodada quando a leitura dos índices é negada e preserva o histórico", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  await a.ponto([]);
  await publicarCopia(a.op);
  const antes = Object.keys((await abrirAcervo(a.op)).indice.pontos);
  const acervo = {
    ...a.acervo,
    ler: (chave: string) => {
      if (chave.slice(65).startsWith("i-")) throw new ErroDeLeitura(false);
      return a.acervo.ler(chave);
    },
  };
  await a.ponto([]);
  await assert.rejects(publicarCopia({ ...a.op, acervo }), ErroDeLeitura);
  assert.deepEqual(Object.keys((await abrirAcervo(a.op)).indice.pontos), antes);
});

test("COR5 recusa leitura negada da lista sem substituir as exclusões", async (t) => {
  const a = await amostraDoAcervo(t);
  const arquivo = a.arquivo("excluido");
  await a.ponto([arquivo]);
  await publicarCopia(a.op);
  await a.excluir(arquivo);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  const acervo = {
    ...a.acervo,
    ler: (chave: string) => {
      if (chave.includes("-x-")) throw new ErroDeLeitura(false);
      return a.acervo.ler(chave);
    },
  };
  await assert.rejects(publicarCopia({ ...a.op, acervo }), ErroDeLeitura);
  const lista = await (await abrirAcervo(a.op)).ultimoRegistroDeExclusoes();
  assert.equal(lista?.eventos.length, 1);
});
