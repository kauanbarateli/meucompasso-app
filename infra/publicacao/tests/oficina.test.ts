/** O que a oficina manda rodar, visto pela fila da máquina: nada pesado roda aqui. */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { oficina } from "../lib/oficina.ts";

const pasta = mkdtempSync(join(tmpdir(), "oficina-"));
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(pasta, { recursive: true, force: true });
});

/** Uma cópia só com o que a compatibilidade lê e devolve ao que era: as migrações, no Git. */
function copia(nome: string) {
  const raiz = join(pasta, nome);
  mkdirSync(join(raiz, "infra/banco/migracoes"), { recursive: true });
  writeFileSync(join(raiz, "infra/banco/migracoes/202601010000_a.sql"), "SELECT 1;\n");
  const git = (...argumentos: string[]) => spawnSync("git", ["-C", raiz, ...argumentos]);
  git("init", "--quiet");
  git("add", "--all");
  git("-c", "user.name=E", "-c", "user.email=e@exemplo.invalid", "commit", "--quiet", "-m", "v");
  return raiz;
}

describe("compatibilidade", () => {
  it("roda os testes de banco da versão no ar, sem a conferência do catálogo", async () => {
    const anterior = copia("anterior");
    const fila = join(pasta, "fila");
    writeFileSync(
      fila,
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$0.pedido"\necho "$VERIFICAR_COM_FOLGA" > "$0.folga"\n',
    );
    chmodSync(fila, 0o700);
    vi.stubEnv("PUBLICACAO_FILA", fila);
    vi.stubEnv("VEZ_ATIVA", "");
    vi.stubEnv("VERIFICAR_COM_FOLGA", "");

    const { compatibilidade } = oficina({ repositorio: anterior, copias: pasta });
    await compatibilidade(anterior, copia("nova"));

    const pedido = readFileSync(`${fila}.pedido`, "utf8").trim().split("\n");
    expect(pedido).toEqual(expect.arrayContaining(["banco", "apps", "modules", "packages"]));
    // Roda na mesma máquina do verificar, com os mesmos prazos.
    expect(readFileSync(`${fila}.folga`, "utf8").trim()).toBe("1");
    // Ela compara o catálogo com o que o código declara: coluna nova a reprova sempre.
    expect(pedido.join(" ")).toContain("--exclude **/inventario.banco.test.ts");
    // Estes pedem que o código conheça cada tabela: tabela nova os reprova sempre.
    expect(pedido.join(" ")).toContain("--exclude **/inventario-exclusao.banco.test.ts");
    expect(pedido.join(" ")).toContain("--exclude **/eliminacao-com-dados.banco.test.ts");
    const nomes = new RegExp(pedido[pedido.indexOf("--testNamePattern") + 1] as string);
    const isolamento = readFileSync(
      new URL("../../../apps/web/tests/isolamento.banco.test.ts", import.meta.url),
      "utf8",
    );
    const casos = [...isolamento.matchAll(/^ *it\(\s*"([^"]+)"/gm)].map(
      ([, caso]) => caso as string,
    );
    expect(casos.length).toBeGreaterThan(20);
    expect(casos.filter((caso) => !nomes.test(caso))).toEqual([
      "não mostra a B nem deixa B mexer em linha de A",
    ]);
  });
});
