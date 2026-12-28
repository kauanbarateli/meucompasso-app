import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { conectar, criarBase } from "../local.ts";

const pasta = new URL("../migracoes/", import.meta.url);
const nova = "202612271450_fotos_participantes.sql";
const base = `teste_${randomBytes(6).toString("hex")}`;
const admin = () => ({ ...inject("banco"), banco: "postgres" });
let conexao: Awaited<ReturnType<typeof conectar>>;

beforeAll(async () => {
  await criarBase(admin(), base);
  const fundacao = await conectar(admin());
  await fundacao.query(`DROP DATABASE ${base} WITH (FORCE)`);
  await fundacao.query(`CREATE DATABASE ${base} OWNER app_migrator`);
  await fundacao.end();
  conexao = await conectar(admin(), "app_migrator", base);
});
afterAll(async () => {
  await conexao?.end();
  const fundacao = await conectar(admin());
  await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
  await fundacao.end();
});

it("registra por titular os eventos reclassificados e remove recursos da cópia até releitura", async () => {
  for (const nome of readdirSync(pasta)
    .sort()
    .filter((item) => item < nova))
    await conexao.query(readFileSync(new URL(nome, pasta), "utf8"));
  await conexao.query(`
    INSERT INTO accounts (owner_id, timezone, created_at) VALUES
      ('0198a000-0000-7000-8000-00000000000a','UTC',now()),
      ('0198a000-0000-7000-8000-00000000000b','UTC',now());
    INSERT INTO change_counters (owner_id,last_change) VALUES
      ('0198a000-0000-7000-8000-00000000000a',7);
    INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
      SELECT owner_id, owner_id, 'google', 'conta-sintetica', 'Conta sintética', now(), now(), 'web' FROM accounts;
    INSERT INTO connection_permissions (owner_id,connection_id,permission,granted)
      SELECT owner_id,id,'consultar_eventos',true FROM connections;
    INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,sync_cursor,changed_at,changed_channel)
      SELECT owner_id,id,id,'calendario','Agenda',true,'cursor-antigo',now(),'web' FROM connections;
    INSERT INTO google_events (owner_id,id,calendar_id,external_id,attendees,attendees_incomplete,recurrence,changed_at)
      SELECT owner_id,id,id,'evento','[{"name":"Sala sintética","email":"sala@exemplo.invalid","response":null}]'::jsonb,
        false, ARRAY['RRULE:FREQ=WEEKLY'],now() FROM google_calendars;
  `);
  await conexao.query(readFileSync(new URL(nova, pasta), "utf8"));
  const diarios =
    await conexao.query(`SELECT owner_id::text, change_number::int, entity_type, entity_version
    FROM change_log WHERE entity_type='evento_google' ORDER BY owner_id`);
  expect(diarios.rows).toEqual([
    {
      owner_id: "0198a000-0000-7000-8000-00000000000a",
      change_number: 8,
      entity_type: "evento_google",
      entity_version: 2,
    },
    {
      owner_id: "0198a000-0000-7000-8000-00000000000b",
      change_number: 1,
      entity_type: "evento_google",
      entity_version: 2,
    },
  ]);
  const eventos =
    await conexao.query(`SELECT owner_id::text, version, fields->>'attendees' AS participantes,
    fields->>'attendees_incomplete' AS incompletos FROM sync_google_event_records ORDER BY owner_id`);
  expect(eventos.rows).toEqual([
    {
      owner_id: "0198a000-0000-7000-8000-00000000000a",
      version: 2,
      participantes: "[]",
      incompletos: "true",
    },
    {
      owner_id: "0198a000-0000-7000-8000-00000000000b",
      version: 2,
      participantes: "[]",
      incompletos: "true",
    },
  ]);
  const guardados = await conexao.query(
    "SELECT attendees, attendees_verified FROM google_events ORDER BY owner_id",
  );
  expect(guardados.rows).toHaveLength(2);
  expect(JSON.stringify(guardados.rows)).toContain("sala@exemplo.invalid");
  expect(guardados.rows.every((linha) => linha.attendees_verified === false)).toBe(true);
  const cursores = await conexao.query(
    "SELECT sync_cursor FROM google_calendars ORDER BY owner_id",
  );
  expect(cursores.rows).toEqual([{ sync_cursor: null }, { sync_cursor: null }]);
});
