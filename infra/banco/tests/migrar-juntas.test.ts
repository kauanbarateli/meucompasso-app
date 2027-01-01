import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { Client } from "pg";
import { describe, expect, it } from "vitest";
import { migrar } from "../migrar.ts";

function migracoes() {
  const pasta = mkdtempSync(join(tmpdir(), "juntas-"));
  writeFileSync(join(pasta, "1_antes.sql"), "SELECT 'antes'");
  writeFileSync(join(pasta, "2_papel.sql"), "ALTER ROLE papel SET work_mem = '4MB'");
  return pathToFileURL(pasta + sep);
}

/** A conexão de mentira: o comando do papel perde a disputa `vezes` vezes. */
function mentira(vezes: number, erro = new Error("tuple concurrently updated")) {
  const recebido: string[] = [];
  let faltam = vezes;
  const conexao = {
    async query(texto: string) {
      recebido.push(texto);
      if (texto.startsWith("ALTER ROLE") && faltam > 0) {
        faltam -= 1;
        throw erro;
      }
      return { rows: [] };
    },
  } as unknown as Client;
  const quantos = (inicio: string) => recebido.filter((texto) => texto.startsWith(inicio)).length;
  return { conexao, quantos };
}

describe("duas bases migrando no mesmo servidor", () => {
  it("repete a migração que disputou o papel, sem repetir as que já entraram", async () => {
    const { conexao, quantos } = mentira(2);

    expect(await migrar(conexao, { pasta: migracoes() })).toEqual(["1_antes.sql", "2_papel.sql"]);
    expect(quantos("ALTER ROLE")).toBe(3);
    expect(quantos("SELECT 'antes'")).toBe(1);
  });

  it("na transação única, desfaz e repete tudo, e devolve cada nome uma vez", async () => {
    const { conexao, quantos } = mentira(1);

    expect(await migrar(conexao, { tudoOuNada: true, pasta: migracoes() })).toEqual([
      "1_antes.sql",
      "2_papel.sql",
    ]);
    expect(quantos("SELECT 'antes'")).toBe(2);
    expect(quantos("COMMIT")).toBe(1);
  });

  it("outro erro sobe na primeira, e a disputa que não passa também sobe", async () => {
    const outro = mentira(1, new Error("sintaxe"));
    await expect(migrar(outro.conexao, { pasta: migracoes() })).rejects.toThrow("sintaxe");
    expect(outro.quantos("ALTER ROLE")).toBe(1);

    const sempre = mentira(99);
    await expect(migrar(sempre.conexao, { tudoOuNada: true, pasta: migracoes() })).rejects.toThrow(
      "tuple concurrently updated",
    );
    expect(sempre.quantos("ALTER ROLE")).toBe(5);
  });
});
