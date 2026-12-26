/**
 * `delete_current_account` é o único caminho da pessoa para apagar a conta. Quem a roda ignora
 * a segurança por linha: o que protege as outras contas é o filtro de titular dentro dela.
 */
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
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
 * Chama a função no papel da pessoa e diz que contas sobraram. Tudo numa transação desfeita no
 * fim: a contraprova pode trocar a função sem deixar rastro.
 */
async function sobram({ titular, antes }: { titular?: string; antes?: string }) {
  const { database } = ambiente.configuracao("app_service");
  const { host, porta, senha, usuario } = inject("banco");
  const admin = new pg.Client({ host, port: porta, user: usuario, password: senha, database });
  await admin.connect();
  try {
    await admin.query("BEGIN");
    if (antes) await admin.query(antes);
    await admin.query("SET LOCAL ROLE app_person");
    await admin.query("SELECT set_config('app.owner_id', $1, true)", [titular ?? ""]);
    await admin.query("SELECT delete_current_account()");
    await admin.query("RESET ROLE");
    const { rows } = await admin.query<{ owner_id: string }>(
      "SELECT owner_id FROM accounts WHERE owner_id = ANY($1) ORDER BY 1",
      [[a.titular, b.titular]],
    );
    return rows.map((linha) => linha.owner_id);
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
    expect(await sobram({ titular: a.titular })).toEqual([b.titular]);
  });

  it("sem titular na transação, não apaga nenhuma", async () => {
    expect(await sobram({})).toEqual([a.titular, b.titular].sort());
  });

  it("contraprova: sem o filtro, a outra conta vai junto", async () => {
    expect(await sobram({ titular: a.titular, antes: SEM_FILTRO })).toEqual([]);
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
