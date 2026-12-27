import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { amostraDoAcervo } from "../OP-06/apoio-acervo.ts";
import { publicarCopia } from "../OP-06/copia-simulada.ts";
import { planejarExpurgo } from "../OP-06/guarda-simulada.ts";

test("OP-11 mede saída do acervo em trinta dias para cem contas sintéticas", async (t) => {
  const a = await amostraDoAcervo(t);
  const arquivos = Array.from({ length: 100 }, (_, i) => ({
    ...a.arquivo(`pessoa-${i}`, randomBytes(32 * 1024)),
    owner_id: randomUUID(),
  }));
  let bytesLidos = 0;
  let leituras = 0;
  const acervo = {
    ...a.acervo,
    async ler(chave: string) {
      const corpo = await a.acervo.ler(chave);
      if (!corpo) return null;
      leituras += 1;
      return corpo.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(parte, controle) {
            bytesLidos += parte.byteLength;
            controle.enqueue(parte);
          },
        }),
      );
    },
  };
  const op = { ...a.op, acervo };
  for (let dia = 0; dia < 30; dia += 1) {
    a.irPara(dia);
    await a.ponto(arquivos);
    assert.equal((await publicarCopia(op)).completo, true);
    const plano = await planejarExpurgo(op);
    assert.equal(plano.pendencias, 0);
    for (const chave of plano.chaves) a.acervo.perder(chave);
  }
  assert.ok(bytesLidos > 0);
  assert.ok(leituras > 0);
  t.diagnostic(
    JSON.stringify({
      contas: 100,
      bytes_por_conta: 32 * 1024,
      dias: 30,
      saida_bytes: bytesLidos,
      leituras,
    }),
  );
});
