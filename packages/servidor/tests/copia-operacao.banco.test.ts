import { instante } from "@app/base/tempo";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { estadoDaCopia } from "../copia.ts";
import { criarGuardaDiagnostica } from "../diagnostico.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  await ambiente.comoAdmin(
    "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
  );
});
afterAll(async () => {
  await ambiente.fechar();
});

it("mostra a idade e abre uma vez os episódios aos 30 e 45 minutos", async () => {
  await ambiente.comoAdmin("TRUNCATE recovery.changes");
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'item', '{"id":"sintetico"}'::jsonb, '2026-12-27T10:00:00Z')`);
  const enviarAlerta = vi.fn();
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {}, enviarAlerta });
  await guarda.conferirCopia(instante("2026-12-27T10:29:59Z"));
  expect(enviarAlerta).not.toHaveBeenCalled();
  await guarda.conferirCopia(instante("2026-12-27T10:30:00Z"));
  await guarda.conferirCopia(instante("2026-12-27T10:30:30Z"));
  await guarda.conferirCopia(instante("2026-12-27T10:45:00Z"));
  expect(enviarAlerta.mock.calls.map(([alerta]) => alerta.codigo)).toEqual([
    "copia_atrasada",
    "copia_incidente",
  ]);
  const resumo = await guarda.resumo(instante("2026-12-27T10:45:00Z"));
  expect(resumo.copia).toMatchObject({ idadeMs: 45 * 60_000, contagem: 1, situacao: "incidente" });
  expect(JSON.stringify(resumo.alertas)).not.toContain("sintetico");
});

it("pausa aos 55 minutos e o interruptor permite retomar", async () => {
  await ambiente.comoAdmin("TRUNCATE recovery.changes");
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'item', NULL, '2026-12-27T10:00:00Z')`);
  const agora = instante("2026-12-27T10:55:00Z");
  expect((await estadoDaCopia(ambiente.banco, agora)).interromperGravacoes).toBe(true);
  await ambiente.comoAdmin("UPDATE recovery.copy_control SET protection_enabled = false");
  try {
    expect((await estadoDaCopia(ambiente.banco, agora)).interromperGravacoes).toBe(false);
  } finally {
    await ambiente.comoAdmin("UPDATE recovery.copy_control SET protection_enabled = true");
  }
});

it("a visita da fila registra os dois alertas sem criar visita própria", async () => {
  const { criarExecutor } = await import("../trabalhos.ts");
  await ambiente.comoAdmin("TRUNCATE recovery.changes, recovery.copy_alerts RESTART IDENTITY");
  await ambiente.comoAdmin("UPDATE recovery.copy_episodes SET active = false");
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'visita', NULL, clock_timestamp() - interval '46 minutes')`);
  const agora = new Date().toISOString() as import("@app/base/tempo").Instante;
  const executor = criarExecutor({ ...ambiente.fontes, relogio: { agora: () => agora } });
  await executor.executar();
  await executor.executar();
  const alertas = await ambiente.comoAdmin<{ code: string }>(
    "SELECT code FROM recovery.copy_alerts ORDER BY code",
  );
  expect(alertas).toEqual([{ code: "copia_atrasada" }, { code: "copia_incidente" }]);
});
