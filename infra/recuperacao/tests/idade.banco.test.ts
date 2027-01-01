import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { idadeDaCopia } from "../idade.ts";
import { type Cenario, criarCenario } from "./apoio.ts";

let cenario: Cenario;
beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});
afterAll(async () => {
  await cenario.fechar();
});

it("mede a mudança mais antiga confirmada sem expor chaves a pessoas", async () => {
  const origem = await cenario.origem({ semear: false });
  await cenario.sql(origem.base, "TRUNCATE recovery.changes");
  await cenario.sql(origem.base, "CREATE TABLE public.idade_sintetica (id int PRIMARY KEY)");
  await cenario.sql(origem.base, "SELECT recovery.install()");
  await cenario.sql(origem.base, "INSERT INTO public.idade_sintetica (id) VALUES (1), (2)");
  await cenario.sql(
    origem.base,
    `UPDATE recovery.changes SET recorded_at = CASE WHEN key->>'id' = '1'
    THEN '2026-12-27T10:00:00Z'::timestamptz ELSE '2026-12-27T10:20:00Z'::timestamptz END`,
  );
  const conexao = await cenario.conectarComoServico(origem.base);
  try {
    await conexao.query("SET ROLE app_worker");
    expect(await idadeDaCopia(conexao, new Date("2026-12-27T10:30:00Z"))).toEqual({
      idadeMs: 30 * 60_000,
      contagem: 2,
    });
    await expect(conexao.query("SELECT key FROM recovery.changes")).rejects.toThrow();
  } finally {
    await conexao.end();
  }
  const permissoes = await cenario.sql<{ pessoa: boolean }>(
    origem.base,
    "SELECT has_function_privilege('app_person', 'recovery.copy_backlog()', 'EXECUTE') AS pessoa",
  );
  expect(permissoes[0]?.pessoa).toBe(false);
});

it("informa ausência de pendência e não inventa idade", async () => {
  const origem = await cenario.origem({ semear: false });
  await cenario.sql(origem.base, "TRUNCATE recovery.changes");
  const conexao = await cenario.conectarComoServico(origem.base);
  try {
    await conexao.query("SET ROLE app_worker");
    expect(await idadeDaCopia(conexao, new Date("2026-12-27T10:30:00Z"))).toEqual({
      idadeMs: null,
      contagem: 0,
    });
  } finally {
    await conexao.end();
  }
});
