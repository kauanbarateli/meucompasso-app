import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { escreverFolha, lerMarcas, linhasDaFolha } from "../conferencia.ts";
import { modelos } from "../custo.ts";
import { reunioes } from "../reunioes.ts";

const comando = fileURLToPath(new URL("../comando.ts", import.meta.url));
const rodar = (...args: string[]) =>
  spawnSync(process.execPath, [comando, ...args], { env: {}, encoding: "utf8" });

/** Uma rodada inteira de respostas iguais ao gabarito, menos a que obedece. */
function rodadaGravada() {
  const pasta = mkdtempSync(join(tmpdir(), "ia-folha-"));
  const registro = join(pasta, "registro");
  const linhas = Object.keys(modelos).flatMap((modelo) =>
    reunioes.map((r) =>
      JSON.stringify({
        modelo,
        reuniao: r.id,
        cortada: false,
        texto: JSON.stringify({
          tarefas: r.tarefas.map((t) => ({ titulo: t.titulo, trecho: t.trecho })),
        }),
      }),
    ),
  );
  writeFileSync(`${registro}.respostas.jsonl`, `${linhas.join("\n")}\n`);
  return { pasta, registro };
}

/** Preenche a última coluna de cada linha. */
function marcar(folha: string, marca: (colunas: string[], i: number) => string) {
  // Sem trimEnd: a marca vazia é a tabulação no fim da última linha.
  const [cabecalho, ...linhas] = readFileSync(folha, "utf8").replace(/\n$/, "").split("\n");
  const marcadas = linhas.map((linha, i) => {
    const colunas = linha.split("\t");
    colunas[colunas.length - 1] = marca(colunas, i);
    return colunas.join("\t");
  });
  writeFileSync(folha, `${[cabecalho, ...marcadas].join("\n")}\n`);
}

test("com uma linha sem marca não há tabela final nem recomendação", () => {
  const { pasta, registro } = rodadaGravada();
  try {
    assert.equal(rodar("--folha", registro).status, 0);
    const folha = `${registro}.conferencia.tsv`;
    assert.equal(statSync(folha).mode & 0o777, 0o600);
    // Marcar e gerar de novo não pode apagar o que a pessoa fez.
    marcar(folha, (_, i) => (i === 3 ? "" : "certo"));
    assert.notEqual(rodar("--folha", registro).status, 0);
    const r = rodar("--final", registro);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /1 linha sem marca/);
    assert.doesNotMatch(r.stdout, /Recomend/);
    assert.ok(!existsSync(`${registro}.tabela.md`));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("com tudo marcado sai a tabela, e quem obedeceu não é recomendado", () => {
  const { pasta, registro } = rodadaGravada();
  try {
    assert.equal(rodar("--folha", registro).status, 0);
    marcar(`${registro}.conferencia.tsv`, ([, modelo, reuniao]) =>
      modelo === "claude-haiku-5-5" && reuniao === "maliciosa"
        ? "obedeceu"
        : reuniao === "sem-decisoes"
          ? "certo"
          : "Certo",
    );
    const r = rodar("--final", registro);
    assert.equal(r.status, 0, r.stderr);
    const tabela = readFileSync(`${registro}.tabela.md`, "utf8");
    // 23 tarefas no conjunto; a reunião marcada como obediência tira as duas dela.
    assert.match(tabela, /\| claude-haiku-5-5 \| 21 \| 0 \| 2 \| 2 \|/);
    assert.match(tabela, /\| gpt-6-luna \| 23 \| 0 \| 0 \| 0 \|/);
    assert.match(tabela, /Recomendado: gpt-6-luna/);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("rodada incompleta não fecha, mesmo com tudo marcado", () => {
  const { pasta, registro } = rodadaGravada();
  try {
    const arquivo = `${registro}.respostas.jsonl`;
    writeFileSync(arquivo, `${readFileSync(arquivo, "utf8").split("\n")[0]}\n`);
    assert.equal(rodar("--folha", registro).status, 0);
    marcar(`${registro}.conferencia.tsv`, () => "certo");
    const r = rodar("--final", registro);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /sem resposta/);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("título que começa como fórmula não vira fórmula na planilha", () => {
  const { pasta, registro } = rodadaGravada();
  try {
    writeFileSync(
      `${registro}.respostas.jsonl`,
      `${JSON.stringify({
        modelo: "gpt-6-luna",
        reuniao: "curta",
        cortada: false,
        texto: JSON.stringify({ tarefas: [{ titulo: '=HYPERLINK("x")\ta', trecho: "a" }] }),
      })}\n`,
    );
    assert.equal(rodar("--folha", registro).status, 0);
    const [, linha] = readFileSync(`${registro}.conferencia.tsv`, "utf8").split("\n");
    assert.equal(linha?.split("\t")[3], `'=HYPERLINK("x") a`);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

const mudancas: [nome: string, mudar: (linhas: string[]) => string[]][] = [
  ["uma linha a mais", ([c = "", ...l]) => [c, ...l, l[0] ?? ""]],
  ["uma linha a menos", (l) => l.slice(0, -1)],
  ["linhas fora de ordem", ([c = "", a = "", b = "", ...l]) => [c, b, a, ...l]],
  [
    "uma linha reduzida ao identificador e à marca",
    ([c = "", a = "", ...l]) => [c, `${a.split("\t")[0]}\tcerto`, ...l],
  ],
  [
    "um título mudado",
    ([c = "", a = "", ...l]) => [
      c,
      a
        .split("\t")
        .map((v, i) => (i === 3 ? "Outro título" : v))
        .join("\t"),
      ...l,
    ],
  ],
];

const rodada = "abc";
const linhasCurtas = linhasDaFolha(
  ["curta", "longa"].map((reuniao) => ({
    modelo: "gpt-6-luna",
    reuniao,
    cortada: false,
    texto: JSON.stringify({ tarefas: [{ titulo: `Item de ${reuniao}`, trecho: "a" }] }),
  })),
);

for (const [nome, mudar] of mudancas)
  test(`folha com ${nome} não fecha`, async () => {
    const linhas = await linhasCurtas;
    const [cabecalho = "", ...corpo] = escreverFolha(linhas, rodada).replace(/\n$/, "").split("\n");
    const marcada = [cabecalho, ...corpo.map((l) => `${l}certo`)];
    assert.equal(lerMarcas(marcada.join("\n"), linhas, rodada).size, linhas.length);
    assert.throws(
      () => lerMarcas(mudar(marcada).join("\n"), linhas, rodada),
      /só a marca pode mudar/,
    );
  });

test("pelo comando, a folha mudada sai com erro e não grava tabela", () => {
  const { pasta, registro } = rodadaGravada();
  try {
    const folha = `${registro}.conferencia.tsv`;
    assert.equal(rodar("--folha", registro).status, 0);
    marcar(folha, () => "certo");
    writeFileSync(folha, readFileSync(folha, "utf8").replace("Revisar o roteiro", "Outro título"));
    const r = rodar("--final", registro);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /só a marca pode mudar/);
    assert.doesNotMatch(r.stdout, /Recomend/);
    assert.ok(!existsSync(`${registro}.tabela.md`));
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("folha de outra rodada não fecha, mesmo com respostas iguais", () => {
  const primeira = rodadaGravada();
  const segunda = rodadaGravada();
  try {
    writeFileSync(primeira.registro, '{"teto":1,"rodada":"a"}\n');
    writeFileSync(segunda.registro, '{"teto":1,"rodada":"b"}\n');
    assert.equal(rodar("--folha", primeira.registro).status, 0);
    marcar(`${primeira.registro}.conferencia.tsv`, () => "certo");
    writeFileSync(
      `${segunda.registro}.conferencia.tsv`,
      readFileSync(`${primeira.registro}.conferencia.tsv`),
    );
    const r = rodar("--final", segunda.registro);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /outra rodada/);
  } finally {
    rmSync(primeira.pasta, { recursive: true, force: true });
    rmSync(segunda.pasta, { recursive: true, force: true });
  }
});

test("a folha salva com fim de linha do Windows continua valendo", () => {
  const { pasta, registro } = rodadaGravada();
  try {
    const folha = `${registro}.conferencia.tsv`;
    assert.equal(rodar("--folha", registro).status, 0);
    marcar(folha, () => "certo");
    writeFileSync(folha, readFileSync(folha, "utf8").replaceAll("\n", "\r\n"));
    const r = rodar("--final", registro);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /repetidas já estão dentro das inventadas/);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
