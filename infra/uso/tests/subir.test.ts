/**
 * Sobe, para, sobe de novo e atualiza, com o dado no lugar, e uma conta vencida é apagada pelo
 * agendador do ambiente. No projeto e nas portas de prova
 * (`USO_PROVA`), nunca nos de quem usa. Compila e usa Docker: só no GitHub.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { conectar } from "../../banco/local.ts";
import { alvo } from "../regras.ts";
import { senhaDe } from "../senha.ts";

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
    senha: senhaDe(pasta, "postgres"),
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

  it("guarda o que foi escrito ao parar, subir e atualizar, e apaga a conta vencida", async () => {
    expect(rodar("subir").stderr).toBe("");
    // Criada com o papel das migrações, como as outras: a cópia de segurança instala a captura
    // em toda tabela, e só a dona dela pode.
    await consultar(
      "SET ROLE app_migrator; CREATE TABLE marca (texto text PRIMARY KEY); INSERT INTO marca VALUES ('fica')",
    );
    expect(rodar("parar").status).toBe(0);

    expect(rodar("subir").status).toBe(0);
    expect(await consultar("SELECT texto FROM marca")).toEqual([{ texto: "fica" }]);

    // Compila ao lado, copia, migra e troca: o que estava escrito continua.
    const atualizado = rodar("atualizar");
    expect(atualizado.status, atualizado.stderr).toBe(0);
    expect(atualizado.stdout).toContain("Cópia guardada em");
    expect(await consultar("SELECT texto FROM marca")).toEqual([{ texto: "fica" }]);

    // Conta com o prazo da exclusão vencido: quem apaga é o agendador, na visita ao subir.
    const titular = randomUUID();
    await consultar(
      `SET session_replication_role = replica;
       INSERT INTO identity."user" (id, name, email, "emailVerified")
       VALUES ('${titular}', 'Conta Sintética', 'sai@exemplo.invalid', true);
       INSERT INTO accounts
         (owner_id, timezone, created_at, deletion_requested_at, deletion_due_at)
       VALUES ('${titular}', 'America/Sao_Paulo', now() - interval '9 days',
               now() - interval '8 days', now() - interval '1 day')`,
    );
    expect(rodar("parar").status).toBe(0);
    expect(rodar("subir").status).toBe(0);
    await expect
      .poll(() => consultar(`SELECT 1 FROM accounts WHERE owner_id = '${titular}'`), {
        timeout: 120_000,
        interval: 2_000,
      })
      .toEqual([]);
    expect(await consultar(`SELECT 1 FROM identity."user" WHERE id = '${titular}'`)).toEqual([]);
    expect(readFileSync(join(pasta, "exclusoes", "exclusoes.jsonl"), "utf8")).toContain(titular);
  }, 1_800_000);
});
