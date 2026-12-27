/**
 * Sobe, para, sobe de novo e atualiza, com o dado no lugar. No projeto e nas portas de prova
 * (`USO_PROVA`), nunca nos de quem usa. Compila e usa Docker: só no GitHub.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { conectar } from "../../banco/local.ts";
import { alvo } from "../regras.ts";

const COMANDOS = fileURLToPath(new URL("../comandos.ts", import.meta.url));
const pasta = mkdtempSync(join(tmpdir(), "uso-completo-"));
const PROVA = { USO_PROVA: "1", USO_PASTA: pasta };
const rodar = (acao: string) =>
  spawnSync(process.execPath, [COMANDOS, acao], {
    env: { ...process.env, ...PROVA },
    encoding: "utf8",
  });

async function consultar(texto: string) {
  const conexao = await conectar({
    host: "127.0.0.1",
    porta: alvo(PROVA).portaDoBanco,
    usuario: "postgres",
    senha: "",
    banco: "app",
  });
  try {
    return (await conexao.query(texto)).rows;
  } finally {
    await conexao.end();
  }
}

describe.skipIf(!(process.env.CI && process.env.USO_TESTE_COMPLETO))("subir de novo", () => {
  afterAll(() => void rodar("parar"));

  it("guarda o que foi escrito ao parar, subir e atualizar", async () => {
    expect(rodar("subir").stderr).toBe("");
    await consultar("CREATE TABLE marca (texto text); INSERT INTO marca VALUES ('fica')");
    expect(rodar("parar").status).toBe(0);

    expect(rodar("subir").status).toBe(0);
    expect(await consultar("SELECT texto FROM marca")).toEqual([{ texto: "fica" }]);

    // Compila ao lado, copia, migra e troca: o que estava escrito continua.
    const atualizado = rodar("atualizar");
    expect(atualizado.status, atualizado.stderr).toBe(0);
    expect(atualizado.stdout).toContain("Cópia guardada em");
    expect(await consultar("SELECT texto FROM marca")).toEqual([{ texto: "fica" }]);
  }, 1_800_000);
});
