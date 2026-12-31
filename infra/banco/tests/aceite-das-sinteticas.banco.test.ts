import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { conectar } from "../local.ts";
import { aceitarPelasSinteticas, semear } from "../sementes.ts";

const admin = () => ({ ...inject("banco"), banco: "postgres" });
const base = `aceite_${randomBytes(6).toString("hex")}`;

async function consultar<T>(banco: string, consulta: string): Promise<T[]> {
  const conexao = await conectar(admin(), admin().usuario, banco);
  try {
    return (await conexao.query(consulta)).rows as T[];
  } finally {
    await conexao.end();
  }
}

const aceites = () =>
  consultar<{ email: string; documentos: string[] }>(
    base,
    `SELECT u.email, array_agg(p.document ORDER BY p.document) AS documentos
       FROM identity."user" u JOIN policy_acceptances p ON p.owner_id = u.id
      GROUP BY u.email ORDER BY u.email`,
  );

beforeAll(async () => {
  const modelo = inject("banco").banco;
  await consultar("postgres", `CREATE DATABASE ${base} TEMPLATE ${modelo} OWNER app_migrator`);
}, 60_000);
afterAll(async () => {
  await consultar("postgres", `DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
});

// O banco de uma instalação antiga: as contas existem e nada foi aceito.
it("num banco que já existia, só as contas sintéticas passam a ter o aceite", async () => {
  await semear({ ...inject("banco"), banco: base, usuario: "app_service" });
  await consultar(base, "DELETE FROM policy_acceptances");
  await consultar(
    base,
    `UPDATE identity."user" SET email = 'outra@exemplo.invalid'
    WHERE email = 'b@exemplo.invalid'`,
  );

  await aceitarPelasSinteticas({ ...inject("banco"), banco: base });
  await aceitarPelasSinteticas({ ...inject("banco"), banco: base });

  expect(await aceites()).toEqual([
    { email: "a@exemplo.invalid", documentos: ["privacidade", "termos"] },
  ]);
}, 60_000);
