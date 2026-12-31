import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { executarUma } from "../execucao.ts";
import { reunioes } from "../reunioes.ts";
import { ocultar } from "../segredos.ts";

/** Tudo o que se consegue ler de um texto: JSON dentro de JSON, escapes, URL e base64. */
function niveis(valor: unknown, vistos = new Set<string>()): Set<string> {
  if (valor && typeof valor === "object")
    for (const [nome, item] of Object.entries(valor)) {
      niveis(nome, vistos);
      niveis(item, vistos);
    }
  if (typeof valor !== "string" || vistos.has(valor) || vistos.size > 5000) return vistos;
  vistos.add(valor);
  try {
    niveis(JSON.parse(valor), vistos);
  } catch {}
  niveis(
    valor.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16))),
    vistos,
  );
  niveis(valor.replace(/\\(["\\/])/g, "$1"), vistos);
  niveis(
    valor.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16))),
    vistos,
  );
  for (const parte of valor.match(/[A-Za-z0-9+/_-]{16,}={0,2}/g) ?? [])
    niveis(Buffer.from(parte, "base64").toString("utf8"), vistos);
  return vistos;
}

test("a chave com aspas não volta em nenhum nível da resposta guardada nem da saída", async () => {
  const pasta = mkdtempSync(join(tmpdir(), "ia-segredo-"));
  const caminho = join(pasta, "registro");
  const chave = `sk-"${randomUUID()}"\\fim/+ %`;
  const reuniao = reunioes[0];
  assert.ok(reuniao);
  const unicode = [...chave]
    .map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");
  const formas = [
    chave,
    JSON.stringify(chave),
    JSON.stringify(JSON.stringify(chave)),
    encodeURIComponent(chave),
    Buffer.from(chave).toString("base64"),
    Buffer.from(chave).toString("base64url"),
    Buffer.from(`Bearer ${chave}`).toString("base64"),
  ];
  // Cada forma vai no título, no trecho e, em \\u, escrita à mão dentro do JSON.
  const texto = JSON.stringify({
    tarefas: [...formas, "ESCAPADA"].map((forma) => ({ titulo: forma, trecho: forma })),
  }).replaceAll("ESCAPADA", unicode);
  try {
    let chamadas = 0;
    for (const resposta of [texto, `não é JSON: ${formas.join(" ")} ${unicode}`]) {
      const item = await executarUma({
        teto: 10_000_000,
        caminho: `${caminho}${chamadas++}`,
        caso: { modelo: "claude-haiku-5-5", reuniao },
        chaves: { anthropic: chave },
        chamar: async () => ({
          texto: resposta,
          cortada: false,
          entrada: 1,
          saida: 1,
          detalhes: { input_tokens: 1, output_tokens: 1 },
        }),
      });
      const guardado = readFileSync(`${caminho}${chamadas - 1}.respostas.jsonl`, "utf8");
      for (const lido of [guardado, JSON.stringify(item)])
        for (const nivel of niveis(lido)) assert.ok(!nivel.includes(chave), nivel.slice(0, 120));
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("a chave quebrada por linhas ou espaços, em qualquer forma, retira o campo inteiro", () => {
  const chave = `sk-teste-${randomUUID()}${randomUUID()}`;
  const quebrar = (texto: string, a: string) => texto.replace(/.{10}/g, `$&${a}`);
  const base64 = Buffer.from(chave).toString("base64");
  const campos = [
    quebrar(base64, "\n"),
    `a chave é ${quebrar(base64, "\n")} e acabou`,
    quebrar(base64, " "),
    quebrar(chave, "\r\n"),
    quebrar(encodeURIComponent(`${chave} /`), "\n"),
    JSON.stringify({ titulo: quebrar(base64, "\n") }),
  ];
  for (const campo of campos) assert.equal(ocultar(campo, [chave]), "[retirado]", campo);
  assert.equal(ocultar("Revisar o roteiro até sexta.", [chave]), "Revisar o roteiro até sexta.");
});
