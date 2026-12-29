import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { conectar } from "../local.ts";
import { migrar } from "../migrar.ts";

const PRIMEIRA = "202612280900_preferencia_do_menu.sql";
const base = `teste_rev_${randomBytes(6).toString("hex")}`;
const admin = () => ({ ...inject("banco"), banco: "postgres" });
type Conexao = Awaited<ReturnType<typeof conectar>>;
let dona: Conexao;
let antes: unknown[];
let aplicadas: unknown;
const [comFoto, semFoto, foto, objeto] = Array.from({ length: 4 }, () => randomUUID());
const DADOS = [
  "SELECT owner_id, timezone, created_at FROM accounts ORDER BY 1",
  `SELECT owner_id, version, display_name, photo_id, links, changed_at, changed_channel,
     panel_cover_id, panel_focus_x, panel_focus_y FROM account_profiles ORDER BY 1`,
  "SELECT * FROM appearance ORDER BY 1",
  "SELECT * FROM habits ORDER BY 1, 2",
];
const retrato = async () => {
  const linhas = [];
  for (const consulta of DADOS) linhas.push((await dona.query(consulta)).rows);
  return linhas;
};

beforeAll(async () => {
  const fundacao = await conectar(admin());
  await fundacao.query(`CREATE DATABASE ${base} OWNER app_migrator`);
  await fundacao.end();
  const pasta = mkdtempSync(join(tmpdir(), "rev-"));
  const origem = new URL("../migracoes/", import.meta.url);
  const todas = readdirSync(origem).filter((nome) => nome.endsWith(".sql"));
  for (const nome of todas.filter((nome) => nome < PRIMEIRA))
    copyFileSync(fileURLToPath(new URL(nome, origem)), join(pasta, nome));
  expect(todas.filter((nome) => nome >= PRIMEIRA)).toHaveLength(4);
  const migrador = await conectar(admin(), "app_migrator", base);
  await migrar(migrador, { pasta: pathToFileURL(pasta + sep) });
  dona = await conectar({ ...admin(), banco: base });
  await dona.query("SET session_replication_role = replica");
  await dona.query(
    "INSERT INTO accounts (owner_id, timezone, created_at) VALUES ($1,'UTC',now()), ($2,'UTC',now())",
    [comFoto, semFoto],
  );
  await dona.query("DELETE FROM account_profiles");
  await dona.query(
    `INSERT INTO account_profiles (owner_id, version, display_name, panel_cover_id, panel_focus_x, panel_focus_y)
     VALUES ($1, 7, 'Pessoa Sintética', $3, 1200, 8800), ($2, 1, NULL, NULL, 5000, 5000)`,
    [comFoto, semFoto, foto],
  );
  await dona.query(
    "INSERT INTO appearance VALUES ($1, 'grafite', false, true, 5, now(), 'web')",
    [comFoto],
  );
  await dona.query(
    `INSERT INTO habits (owner_id, id, name, started_on, created_at, changed_at, changed_channel)
     VALUES ($1, $2, 'Ler', '2026-12-01', now(), now(), 'web')`,
    [comFoto, objeto],
  );
  await dona.query("SET session_replication_role = origin");
  antes = await retrato();
  aplicadas = await migrar(migrador, { tudoOuNada: true });
  await migrador.end();
}, 120_000);

afterAll(async () => {
  await dona?.end();
  const fundacao = await conectar(admin());
  await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
  await fundacao.end();
});

it("as quatro migrações entram juntas e nenhuma linha antiga muda", async () => {
  expect(antes.map((linhas) => (linhas as unknown[]).length)).toEqual([2, 2, 1, 1]);
  expect(await retrato()).toEqual(antes);
  expect(aplicadas).toEqual([
    PRIMEIRA,
    "202612290900_personagem_de_habitos.sql",
    "202612291000_imagem_do_topo.sql",
    "202612291001_validar_imagem_do_topo.sql",
  ]);
  const versao = await dona.query("SHOW server_version_num");
  expect(Number(versao.rows[0].server_version_num)).toBeGreaterThanOrEqual(180000);
});

it("quem já usava fica sem escolha guardada e a regra nova vale para as linhas antigas", async () => {
  const capas = await dona.query("SELECT owner_id, version, fields FROM sync_panel_cover");
  expect(Object.fromEntries(capas.rows.map((linha) => [linha.owner_id, linha]))).toEqual({
    [comFoto as string]: {
      owner_id: comFoto,
      version: 7,
      fields: { choice: null, photo_id: foto, focus_x: 1200, focus_y: 8800 },
    },
    [semFoto as string]: {
      owner_id: semFoto,
      version: 1,
      fields: { choice: null, photo_id: null, focus_x: 5000, focus_y: 5000 },
    },
  });
  for (const tabela of ["menu_preferences", "habit_characters"])
    expect((await dona.query(`SELECT * FROM ${tabela}`)).rows).toEqual([]);
  const regra = await dona.query(
    "SELECT convalidated FROM pg_constraint WHERE conname = 'account_profiles_panel_cover_choice'",
  );
  expect(regra.rows).toEqual([{ convalidated: true }]);
  await expect(
    dona.query("UPDATE account_profiles SET panel_cover_choice = 'outra'"),
  ).rejects.toMatchObject({ code: "23514" });
});
