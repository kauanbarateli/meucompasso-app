import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { verificarFronteiras } from "../verificar.ts";

it("exige a leitura local de cada consulta declarada disponível sem internet", async () => {
  const raiz = mkdtempSync(join(tmpdir(), "consultas-locais-"));
  function criar(arquivo: string, texto: string) {
    mkdirSync(dirname(join(raiz, arquivo)), { recursive: true });
    writeFileSync(join(raiz, arquivo), texto);
  }

  try {
    criar("pnpm-workspace.yaml", "packages:\n  - modules/*\n");
    criar("produto.json", '{"nome":"Produto Sintético"}');
    criar("modules/tarefas/package.json", '{"name":"@app/tarefas","type":"module"}');
    criar("contracts/sync/v1/consultas-locais.json", '{"tarefasDeHoje":"tarefas"}');
    criar("modules/tarefas/local.ts", "export function outraConsulta() { return []; }");

    expect(await verificarFronteiras(raiz)).toContainEqual({
      regra: "consulta-sem-leitura-local",
      arquivo: "contracts/sync/v1/consultas-locais.json",
      alvo: "modules/tarefas/local.ts: tarefasDeHoje",
    });

    criar("modules/tarefas/local.ts", "export async function tarefasDeHoje() { return []; }");
    expect(await verificarFronteiras(raiz)).toEqual([]);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
