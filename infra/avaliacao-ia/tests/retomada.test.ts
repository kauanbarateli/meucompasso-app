import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { executarUma } from "../execucao.ts";
import { reunioes } from "../reunioes.ts";
import { estimarPedido } from "../rodada.ts";

const comando = fileURLToPath(new URL("../comando.ts", import.meta.url));
const curta = reunioes.find((r) => r.id === "curta");
if (!curta) throw new Error("curta");
const caso = { modelo: "claude-haiku-5-5", reuniao: curta };
const chaves = { anthropic: "falsa" };
const semResposta = async () => {
  throw new Error("rede caiu");
};
const respondida = async () => ({
  texto: JSON.stringify({ tarefas: [] }),
  cortada: false,
  entrada: 1,
  saida: 1,
});

async function comRegistro(usar: (caminho: string, pasta: string) => Promise<void>) {
  const pasta = mkdtempSync(join(tmpdir(), "ia-retomada-"));
  try {
    await usar(join(pasta, "registro"), pasta);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

test("chamada sem resposta fica incerta, não repete sozinha e continua contando no teto", () =>
  comRegistro(async (caminho) => {
    const { reserva } = estimarPedido(caso.modelo, caso.reuniao);
    const teto = reserva * 2;
    let chamadas = 0;
    const chamar = () => {
      chamadas++;
      return semResposta();
    };
    await executarUma({ teto, caminho, caso, chaves, chamar });
    await assert.rejects(
      () => executarUma({ teto, caminho, caso, chaves, chamar }),
      /chamada incerta/,
    );
    assert.equal(chamadas, 1);
    await executarUma({ teto, caminho, caso, chaves, chamar, repetir: true });
    assert.equal(chamadas, 2);
    await assert.rejects(
      () => executarUma({ teto, caminho, caso, chaves, chamar, repetir: true }),
      /teto esgotado/,
    );
  }));

test("chamada respondida não repete nem com --repetir", () =>
  comRegistro(async (caminho) => {
    const teto = 10_000_000;
    await executarUma({ teto, caminho, caso, chaves, chamar: respondida });
    await assert.rejects(
      () => executarUma({ teto, caminho, caso, chaves, chamar: respondida, repetir: true }),
      /já respondida/,
    );
  }));

test("ao retomar, o comando pula a respondida e a incerta, e só a incerta volta com --repetir", () =>
  comRegistro(async (caminho, pasta) => {
    const teto = 10_000_000;
    await executarUma({ teto, caminho, caso, chaves, chamar: respondida });
    const longa = reunioes.find((r) => r.id === "longa");
    assert.ok(longa);
    await executarUma({
      teto,
      caminho,
      caso: { modelo: caso.modelo, reuniao: longa },
      chaves,
      chamar: semResposta,
    });
    // Uma fila de mentira: anota o que seria chamado e não chama ninguém.
    const fila = join(pasta, "fila");
    const anotado = join(pasta, "anotado");
    writeFileSync(fila, `#!/bin/sh\necho "$2 \${10}" >> ${anotado}\n`);
    chmodSync(fila, 0o700);
    const rodar = (...extra: string[]) => {
      writeFileSync(anotado, "");
      const r = spawnSync(process.execPath, [comando, String(teto), caminho, ...extra], {
        env: { FILA: fila, OPENAI_API_KEY: "falsa", ANTHROPIC_API_KEY: "falsa" },
        encoding: "utf8",
      });
      assert.equal(r.status, 0, r.stderr);
      return { saida: r.stdout, pedidos: readFileSync(anotado, "utf8").trim().split("\n") };
    };
    const semRepetir = rodar();
    assert.equal(semRepetir.pedidos.length, 22);
    assert.match(semRepetir.saida, /incerta.*claude-haiku-5-5\/longa/);
    assert.ok(!semRepetir.pedidos.some((p) => p.includes("claude-haiku-5-5 longa")));
    const repetindo = rodar("--repetir");
    assert.equal(repetindo.pedidos.length, 23);
    assert.ok(
      repetindo.pedidos.some(
        (p) => p.includes("claude-haiku-5-5 longa") && p.includes("--repetir"),
      ),
    );
    assert.ok(!repetindo.pedidos.some((p) => p.includes("claude-haiku-5-5 curta")));
  }));
