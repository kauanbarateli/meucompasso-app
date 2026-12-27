/**
 * Uma tabela com titular criada depois da exclusão fica ao alcance de quem apaga a conta quando o
 * banco migra, sem ninguém escrever as duas linhas; a sem titular não ganha nada (ADR 0070).
 */
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../../../apps/web/servidor/montagem.ts";
import { simularRegistroDeExclusoes } from "../../../packages/conectores/simulador-exclusoes.ts";
import { criarEliminacao } from "../../../packages/servidor/eliminacao.ts";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { moduloQueApaga } from "../../../packages/testes/tests/modulo-que-apaga.ts";
import { migrar } from "../migrar.ts";

const DIA = 24 * 60 * 60 * 1000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

/** Como uma migração faz: com o dono das tabelas. */
async function comoMigrador(trabalho: (conexao: pg.Client) => Promise<unknown>) {
  const conexao = new pg.Client(ambiente.configuracao("app_migrator"));
  await conexao.connect();
  try {
    await trabalho(conexao);
  } finally {
    await conexao.end();
  }
}

const titularPorLinha = (tabela: string) => `
  ALTER TABLE ${tabela} ENABLE ROW LEVEL SECURITY;
  ALTER TABLE ${tabela} FORCE ROW LEVEL SECURITY;
  CREATE POLICY titular ON ${tabela} TO app_person
    USING (owner_id = (SELECT current_owner_id()))
    WITH CHECK (owner_id = (SELECT current_owner_id()));`;

/** A pessoa grava e lê, e não apaga: o papel da exclusão não herda dela o que falta. */
const NOVA = `
  CREATE TABLE public.ensaio_novo (
    owner_id uuid NOT NULL REFERENCES accounts (owner_id), id uuid NOT NULL DEFAULT gen_random_uuid(),
    PRIMARY KEY (owner_id, id));
  ${titularPorLinha("public.ensaio_novo")}
  GRANT SELECT, INSERT ON public.ensaio_novo TO app_person;`;

const contas = async (titular: string) =>
  (await ambiente.comoAdmin("SELECT 1 FROM accounts WHERE owner_id = $1", [titular])).length;
const linhas = () =>
  ambiente.comoAdmin<{ titular: string }>("SELECT owner_id AS titular FROM ensaio_novo");

it("a conta fica presa na tabela nova até o banco migrar de novo, e então sai inteira", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await comoMigrador((conexao) => conexao.query(NOVA));
  for (const { titular } of [a, b]) {
    await ambiente.comoAdmin("INSERT INTO ensaio_novo (owner_id) VALUES ($1)", [titular]);
  }
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  const eliminacao = criarEliminacao({
    ...ambiente.fontes,
    modulos: [...MODULOS, moduloQueApaga("ensaio_novo")],
    registrar: () => {},
    registroDeExclusoes: simularRegistroDeExclusoes(),
  });
  ambiente.relogio.avancar(7 * DIA + 60_000);
  await eliminacao.executar();
  expect(await contas(a.titular)).toBe(1);
  expect(await linhas()).toHaveLength(2);

  await comoMigrador((conexao) => migrar(conexao));
  // Passa da espera de quem falhou.
  ambiente.relogio.avancar(DIA);
  await eliminacao.executar();

  expect(await contas(a.titular)).toBe(0);
  expect(await linhas()).toEqual([{ titular: b.titular }]);
});

it("sem titular, ou sem segurança por linha, a tabela nova não ganha nada", async () => {
  await comoMigrador(async (conexao) => {
    await conexao.query(`
      CREATE TABLE public.ensaio_sem_titular (id uuid PRIMARY KEY);
      ALTER TABLE public.ensaio_sem_titular ENABLE ROW LEVEL SECURITY;
      CREATE TABLE public.ensaio_aberto (owner_id uuid PRIMARY KEY);`);
    await migrar(conexao);
  });

  expect(
    await ambiente.comoAdmin(`
      SELECT t AS tabela,
             has_table_privilege('app_eraser', t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS alcanca,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = to_regclass(t)) AS politicas
        FROM unnest(ARRAY['public.ensaio_sem_titular', 'public.ensaio_aberto']) AS t`),
  ).toEqual([
    { tabela: "public.ensaio_sem_titular", alcanca: false, politicas: 0 },
    { tabela: "public.ensaio_aberto", alcanca: false, politicas: 0 },
  ]);
});

it("no banco migrado, toda tabela com titular tem a política de quem apaga", async () => {
  expect(
    await ambiente.comoAdmin(`
      SELECT c.oid::regclass::text AS tabela
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'owner_id' AND NOT a.attisdropped
       WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
         AND n.nspname IN ('public', 'connection_private')
         AND NOT (has_table_privilege('app_eraser', c.oid, 'DELETE') AND EXISTS
               (SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'eliminacao'))`),
  ).toEqual([]);
});
