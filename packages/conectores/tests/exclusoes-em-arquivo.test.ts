/** O registro local de exclusões, depois de uma queda no meio da gravação. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { registroDeExclusoesEmArquivo } from "../exclusoes-em-arquivo.ts";

const disco = vi.hoisted(() => ({ cheio: false }));
vi.mock("node:fs/promises", async (real) => {
  const fs = await real<typeof import("node:fs/promises")>();
  return {
    ...fs,
    async open(...args: Parameters<typeof fs.open>) {
      const arquivo = await fs.open(...args);
      if (disco.cheio) {
        const gravar = arquivo.write.bind(arquivo);
        // Disco cheio: o sistema grava o que cabe e devolve a contagem, sem erro.
        arquivo.write = ((dados: string | Buffer) =>
          gravar(Buffer.from(dados).subarray(0, 10))) as typeof arquivo.write;
      }
      return arquivo;
    },
  };
});

const A = "11111111-1111-4111-8111-111111111111";
const QUANDO = "2026-12-27T12:00:00.000Z" as never;

it("a anotação seguinte a uma linha cortada começa em linha nova", async () => {
  const arquivo = join(mkdtempSync(join(tmpdir(), "registro-")), "exclusoes.jsonl");
  writeFileSync(arquivo, '{"kind":"acco');
  const registro = registroDeExclusoesEmArquivo(arquivo);
  await registro.registrar({ kind: "account", owner_id: A }, QUANDO);
  await registro.registrar({ kind: "account", owner_id: A }, QUANDO);

  const linha = JSON.stringify({ kind: "account", owner_id: A, quando: QUANDO });
  // Sem linha em branco entre as inteiras, e o pedaço sozinho, para ser tirado à mão.
  expect(readFileSync(arquivo, "utf8")).toBe(`{"kind":"acco\n${linha}\n${linha}\n`);
});

it("a gravação que não coube inteira não passa por anotada", async () => {
  const arquivo = join(mkdtempSync(join(tmpdir(), "registro-")), "exclusoes.jsonl");
  const registro = registroDeExclusoesEmArquivo(arquivo);
  disco.cheio = true;
  await expect(registro.registrar({ kind: "account", owner_id: A }, QUANDO)).rejects.toThrow(
    /disco/,
  );
  disco.cheio = false;
  await registro.registrar({ kind: "account", owner_id: A }, QUANDO);

  const linha = JSON.stringify({ kind: "account", owner_id: A, quando: QUANDO });
  expect(readFileSync(arquivo, "utf8")).toBe(`${linha.slice(0, 10)}\n${linha}\n`);
});
