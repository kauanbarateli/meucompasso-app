import { randomBytes } from "node:crypto";
import { expect, inject, it, vi } from "vitest";
import type { TestProject } from "vitest/node";
import type { BancoLocal } from "../../../packages/testes/banco-local.ts";
import { conectar, criarBase } from "../local.ts";
import { migrar } from "../migrar.ts";
import preparar from "../preparar-testes.ts";

const admin = () => ({ ...inject("banco"), banco: "postgres" });

async function consultar(banco: BancoLocal, base: string, texto: string) {
  const conexao = await conectar(banco, "postgres", base);
  try {
    return (await conexao.query(texto)).rows;
  } finally {
    await conexao.end();
  }
}

it("cria a base de teste do zero, mesmo com contêiner no ar e base de migrações antigas", async () => {
  const antiga = `modelo_${randomBytes(6).toString("hex")}`;
  await criarBase(admin(), antiga);
  await consultar(admin(), antiga, "UPDATE migrations.applied SET checksum = 'antiga'");
  const copia = `copia_${randomBytes(6).toString("hex")}`;
  const provide = vi.fn<(chave: "banco", banco: BancoLocal) => void>();
  try {
    const desfazer = await preparar({ provide } as unknown as TestProject);
    const nova = provide.mock.calls[0]?.[1] as BancoLocal;

    expect(nova.banco).not.toBe(antiga);
    // O modelo não aceita quem entre: quem se conectasse a ele faria falhar a cópia de outro teste.
    await expect(conectar(nova)).rejects.toThrow(/not currently accepting connections/);
    await consultar(
      admin(),
      "postgres",
      `CREATE DATABASE ${copia} TEMPLATE ${nova.banco} OWNER app_migrator`,
    );
    const migrador = await conectar(nova, "app_migrator", copia);
    // Conferiria o resumo de cada uma: nenhuma antiga, nenhuma por aplicar.
    expect(await migrar(migrador)).toEqual([]);
    await migrador.end();

    await desfazer();
    // O contêiner já estava no ar: continua, e a base alheia também.
    expect(
      await consultar(
        admin(),
        "postgres",
        `SELECT datname FROM pg_database WHERE datname IN ('${antiga}', '${nova.banco}')`,
      ),
    ).toEqual([{ datname: antiga }]);
  } finally {
    await consultar(admin(), "postgres", `DROP DATABASE IF EXISTS ${copia} WITH (FORCE)`);
    await consultar(admin(), "postgres", `DROP DATABASE IF EXISTS ${antiga} WITH (FORCE)`);
  }
});
