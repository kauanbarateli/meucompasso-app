import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { executarUma } from "../execucao.ts";

const comando = fileURLToPath(new URL("../comando.ts", import.meta.url));

const caso = {
  modelo: "claude-haiku-5-5",
  reuniao: { id: "sintetica", transcricao: "Ana: Eu reviso o mapa.", tarefas: [] },
};
test("liquida uso informado e não grava nem imprime a chave sintética", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "ia-teste-"));
  const caminho = join(pasta, "registro");
  const chave = randomUUID();
  try {
    const resultado = await executarUma({
      teto: 100_000,
      caminho,
      caso,
      chaves: { anthropic: chave },
      chamar: async () => ({
        texto: JSON.stringify({
          tarefas: [{ titulo: chave, responsavel: null, prazo: null, trecho: "Eu reviso o mapa." }],
        }),
        cortada: false,
        entrada: 10,
        saida: 5,
        detalhes: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      }),
    });
    const arquivo = readFileSync(caminho, "utf8");
    assert.ok(arquivo.includes("liquidacao"));
    assert.ok(!arquivo.includes(chave));
    assert.ok(!JSON.stringify(resultado).includes(chave));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("não chama o fornecedor se o teto não cobre a reserva", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "ia-teste-"));
  let chamadas = 0;
  try {
    await assert.rejects(
      () =>
        executarUma({
          teto: 1,
          caminho: join(pasta, "registro"),
          caso,
          chaves: { anthropic: "falsa" },
          chamar: async () => {
            chamadas++;
            return { texto: "{}", entrada: 1, saida: 1, cortada: false };
          },
        }),
      /teto/,
    );
    assert.equal(chamadas, 0);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("comando único enfileira as 24 combinações em sequência", async () => {
  const { writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const pasta = mkdtempSync(join(tmpdir(), "ia-fila-"));
  const fila = join(pasta, "fila");
  const log = join(pasta, "chamadas");
  try {
    writeFileSync(fila, '#!/bin/sh\nprintf "%s\\n" "$2" >> "$TESTE_LOG"\n', { mode: 0o700 });
    const r = spawnSync(process.execPath, [comando, "1000000", join(pasta, "registro")], {
      env: {
        ...process.env,
        FILA: fila,
        TESTE_LOG: log,
        OPENAI_API_KEY: "falsa-a",
        ANTHROPIC_API_KEY: "falsa-b",
      },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 24);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("custo acima da reserva grava o custo real e bloqueia as próximas chamadas", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "ia-teste-"));
  const caminho = join(pasta, "registro");
  let chamadas = 0;
  const opcoes = {
    teto: 100_000_000,
    caminho,
    caso,
    chaves: { anthropic: "falsa" },
    chamar: async () => {
      chamadas++;
      return {
        texto: '{"tarefas":[]}',
        cortada: false,
        entrada: 1_000_000,
        saida: 5,
        detalhes: {
          input_tokens: 1_000_000,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      };
    },
  };
  try {
    await assert.rejects(() => executarUma(opcoes), /custo acima da reserva/);
    const ultimo = JSON.parse(readFileSync(caminho, "utf8").trim().split("\n").at(-1) ?? "");
    // 1 milhão de tokens na faixa longa do Haiku: 0,50 de entrada, mais 5 de saída a 2,50.
    assert.deepEqual([ultimo.tipo, ultimo.valor], ["liquidacao", 500_013]);
    const outro = { ...caso, reuniao: { ...caso.reuniao, id: "outra" } };
    await assert.rejects(() => executarUma({ ...opcoes, caso: outro }), /custo acima da reserva/);
    assert.equal(chamadas, 1);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("erro de chave para na primeira, mostra o código HTTP e sai com erro", async () => {
  const { writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { pathToFileURL } = await import("node:url");
  const pasta = mkdtempSync(join(tmpdir(), "ia-chave-"));
  const fila = join(pasta, "fila");
  const log = join(pasta, "chamadas");
  const recusa = join(pasta, "recusa.mjs");
  try {
    writeFileSync(recusa, 'globalThis.fetch = async () => new Response("{}", { status: 401 });\n');
    writeFileSync(fila, '#!/bin/sh\nshift 3\necho x >> "$TESTE_LOG"\nexec "$@"\n', {
      mode: 0o700,
    });
    const r = spawnSync(process.execPath, [comando, "10000000", join(pasta, "registro")], {
      env: {
        ...process.env,
        NODE_OPTIONS: `--import=${pathToFileURL(recusa)}`,
        FILA: fila,
        TESTE_LOG: log,
        OPENAI_API_KEY: "CHAVE_FALSA_401",
        ANTHROPIC_API_KEY: "CHAVE_FALSA_401",
      },
      encoding: "utf8",
    });
    assert.notEqual(r.status, 0);
    assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1);
    assert.match(r.stderr, /HTTP 401/);
    assert.ok(!(r.stdout + r.stderr).includes("CHAVE_FALSA_401"));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
