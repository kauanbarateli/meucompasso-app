/**
 * `delete_current_account` é o único caminho para apagar a conta, e só o papel da exclusão a
 * chama. Quem a roda ignora a segurança por linha: o que protege as outras contas é o filtro de
 * titular dentro dela.
 */
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/**
 * Chama a função no papel da exclusão e diz que contas e marcadores sobraram. Tudo numa transação desfeita no
 * fim: a contraprova pode trocar a função sem deixar rastro.
 */
async function sobram({
  titular,
  antes,
  comMarcadores = false,
}: {
  titular?: string;
  antes?: string;
  comMarcadores?: boolean;
}) {
  const { database } = ambiente.configuracao("app_service");
  const { host, porta, senha, usuario } = inject("banco");
  const admin = new pg.Client({ host, port: porta, user: usuario, password: senha, database });
  await admin.connect();
  try {
    await admin.query("BEGIN");
    if (antes) await admin.query(antes);
    const titulares = [a.titular, b.titular];
    if (comMarcadores) {
      await admin.query(
        "INSERT INTO connection_account_deletions (owner_id, started_at) VALUES ($1, now()), ($2, now())",
        titulares,
      );
    }
    await admin.query("SET LOCAL ROLE app_eraser");
    await admin.query("SELECT set_config('app.owner_id', $1, true)", [titular ?? ""]);
    await admin.query("SELECT delete_current_account()");
    await admin.query("RESET ROLE");
    const contas = await admin.query<{ owner_id: string }>(
      "SELECT owner_id FROM accounts WHERE owner_id = ANY($1) ORDER BY 1",
      [titulares],
    );
    const marcadores = await admin.query<{ owner_id: string }>(
      "SELECT owner_id FROM connection_account_deletions WHERE owner_id = ANY($1) ORDER BY 1",
      [titulares],
    );
    return {
      contas: contas.rows.map(({ owner_id }) => owner_id),
      marcadores: marcadores.rows.map(({ owner_id }) => owner_id),
    };
  } finally {
    await admin.query("ROLLBACK");
    await admin.end();
  }
}

const SEM_FILTRO = `CREATE OR REPLACE FUNCTION delete_current_account() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $$ DELETE FROM public.accounts $$`;

describe("a exclusão da conta", () => {
  it("apaga a do titular e deixa a outra", async () => {
    expect((await sobram({ titular: a.titular })).contas).toEqual([b.titular]);
  });

  it("a cascata só remove o registro de exclusão de conexões da conta apagada", async () => {
    expect(await sobram({ titular: a.titular, comMarcadores: true })).toEqual({
      contas: [b.titular],
      marcadores: [b.titular],
    });
  });

  it("a pessoa não pode apagar a conta nem retirar o bloqueio das conexões diretamente", async () => {
    for (const apagar of [
      sql`SELECT delete_current_account()`,
      sql`DELETE FROM accounts`,
      sql`DELETE FROM connection_account_deletions`,
    ]) {
      await expect(
        ambiente.banco.comoPessoa(a.titular, (banco) => apagar.execute(banco)),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("sem titular na transação, não apaga nenhuma", async () => {
    expect((await sobram({})).contas).toEqual([a.titular, b.titular].sort());
  });

  it("contraprova: sem o filtro, a outra conta vai junto", async () => {
    expect((await sobram({ titular: a.titular, antes: SEM_FILTRO })).contas).toEqual([]);
  });

  it("não tem política que pareça limitar quem ignora a segurança por linha", async () => {
    const [migrador] = await ambiente.comoAdmin<{ rolbypassrls: boolean }>(
      "SELECT rolbypassrls FROM pg_roles WHERE rolname = 'app_migrator'",
    );
    const politicas = await ambiente.comoAdmin(
      "SELECT policyname FROM pg_policies WHERE 'app_migrator' = ANY(roles)",
    );

    expect(migrador?.rolbypassrls).toBe(true);
    expect(politicas).toEqual([]);
  });
});
