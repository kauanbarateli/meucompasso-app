/** O registro local de exclusões, depois de uma queda no meio da gravação. */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { registroDeExclusoesEmArquivo } from "../exclusoes-em-arquivo.ts";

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
