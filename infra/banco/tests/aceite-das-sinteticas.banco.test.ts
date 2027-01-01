import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { textosAtuais } from "../../../apps/web/legal/textos.ts";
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
  consultar<{ email: string; documentos: Record<string, number> }>(
    base,
    `SELECT u.email, jsonb_object_agg(p.document, p.text_version ORDER BY p.text_version) AS documentos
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
  expect(await aceites()).toEqual([
    { email: "a@exemplo.invalid", documentos: textosAtuais() },
    { email: "b@exemplo.invalid", documentos: textosAtuais() },
  ]);
  await consultar(base, "DELETE FROM policy_acceptances");
  await consultar(
    base,
    `UPDATE identity."user" SET email = 'outra@exemplo.invalid'
    WHERE email = 'b@exemplo.invalid'`,
  );

  await aceitarPelasSinteticas({ ...inject("banco"), banco: base });
  await aceitarPelasSinteticas({ ...inject("banco"), banco: base });

  expect(await aceites()).toEqual([{ email: "a@exemplo.invalid", documentos: textosAtuais() }]);
}, 60_000);
