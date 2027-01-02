import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { executarUma } from "../execucao.ts";
import { reunioes } from "../reunioes.ts";

const reuniao = reunioes[0];
assert.ok(reuniao);
const caso = { modelo: "claude-haiku-5-5", reuniao };
const usage = { input_tokens: 10, output_tokens: 5 };

test("a resposta crua fica guardada e é medida de novo sem chamar ninguém", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "ia-guardada-"));
  const caminho = join(pasta, "registro");
  const chave = randomUUID();
  const texto = JSON.stringify({ tarefas: [reuniao.tarefas[0]] });
  // Com a chave dentro, o campo guardado sai inteiro; a resposta cortada não se mede mesmo.
  const comChave = JSON.stringify({ tarefas: [{ titulo: chave }] });
  try {
    // Dois modelos: a mesma chamada não se repete depois de respondida.
    for (const [modelo, cortada] of [
      ["claude-haiku-5-5", false],
      ["claude-sonnet-5-6", true],
    ] as const)
      await executarUma({
        teto: 10_000_000,
        caminho,
        caso: { modelo, reuniao },
        chaves: { anthropic: chave },
        chamar: async () => ({
          texto: cortada ? comChave : texto,
          cortada,
          entrada: 10,
          saida: 5,
          detalhes: usage,
        }),
      });
    const arquivo = `${caminho}.respostas.jsonl`;
    const guardado = readFileSync(arquivo, "utf8");
    assert.equal(guardado.trim().split("\n").length, 2);
    assert.ok(guardado.includes(reuniao.tarefas[0]?.trecho ?? "?"));
    assert.ok(!guardado.includes(chave));
    assert.equal(statSync(arquivo).mode & 0o777, 0o600);

    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../remedir.ts", import.meta.url)), arquivo],
      { env: {}, encoding: "utf8" },
    );
    assert.equal(r.status, 0, r.stderr);
    const linhas = r.stdout
      .trim()
      .split("\n")
      .map((linha) => JSON.parse(linha));
    assert.deepEqual(
      linhas.map((l) => [l.reuniao, l.notaProvisoria?.encontradas ?? null, l.erro]),
      [
        ["curta", 1, null],
        ["curta", null, "resposta cortada"],
      ],
    );
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("recusa guardar dentro do repositório antes de chamar", async () => {
  const caminho = fileURLToPath(new URL("./registro-proibido", import.meta.url));
  let chamadas = 0;
  await assert.rejects(
    () =>
      executarUma({
        teto: 10_000_000,
        caminho,
        caso,
        chaves: { anthropic: "falsa" },
        chamar: async () => {
          chamadas++;
          return { texto: "{}", cortada: false, entrada: 1, saida: 1 };
        },
      }),
    /configuração/,
  );
  assert.equal(chamadas, 0);
  assert.ok(!existsSync(caminho));
});
