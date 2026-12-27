import { fuso } from "@app/base/tempo";
import { criarApi } from "@app/servidor/api";
import { calcularPessoasAtivas, versaoDasAcoes } from "@app/servidor/atividade";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let a: Ambiente;
beforeEach(async () => {
  a = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterEach(() => a?.fechar());
const DIA = 86_400_000;
const tarefa = { title: { next: "Sintética" }, description: { next: "" }, due_on: { next: null } };
const serie = versaoDasAcoes(MODULOS) as string;
const contar = () => calcularPessoasAtivas(a.banco, serie, a.relogio.agora());
const mais = (ms: number) => new Date(Date.parse(a.relogio.agora()) + ms).toISOString();
const dias = () =>
  a.comoAdmin<{ owner_id: string; day: string }>(
    "SELECT owner_id, day::text FROM activity_private.useful_activity ORDER BY day",
  );

for (const adiante of [1, 1_000, 120_000, 3_600_000]) {
  it(`relógio adiantado ${adiante} ms não apaga o dia`, async () => {
    const p = await a.pessoa();
    a.relogio.avancar(3 * DIA);
    const r = await p.comando("criarTarefa", { created_at: mais(adiante), changes: tarefa });
    expect(r.corpo.receipt.result).toBe("applied");
    expect((await contar()).ativos).toBe(1);
  });
}

it("relógio atrasado 30 s logo depois do cadastro não apaga a primeira ação", async () => {
  const p = await a.pessoa();
  a.relogio.avancar(10_000);
  const r = await p.comando("criarTarefa", { created_at: mais(-30_000), changes: tarefa });
  expect(r.corpo.receipt.result).toBe("applied");
  expect((await contar()).ativos).toBe(1);
});

it("fuso: 23h59 e 0h de São Paulo, e fuso à frente do UTC", async () => {
  const sp = await a.pessoa();
  const ki = await a.pessoa({ fuso: "Pacific/Kiritimati" });
  a.relogio.avancar(5 * DIA); // 21/03 14h UTC
  await sp.comando("criarTarefa", { created_at: "2026-03-20T02:59:59.999Z", changes: tarefa });
  await sp.comando("criarTarefa", { created_at: "2026-03-20T00:00:00-03:00", changes: tarefa });
  await ki.comando("criarTarefa", { created_at: a.relogio.agora(), changes: tarefa });
  await contar();
  expect((await dias()).map((l) => l.day)).toEqual(["2026-03-19", "2026-03-20", "2026-03-22"]);
  expect((await contar()).ativos).toBe(1); // o dia 22 ainda não chegou no UTC
  a.relogio.avancar(DIA);
  expect((await contar()).ativos).toBe(2);
});

it("repetição do mesmo comando, inclusive ao mesmo tempo, não soma e devolve o mesmo recibo", async () => {
  const p = await a.pessoa();
  a.relogio.avancar(DIA);
  const e = p.envelope("criarTarefa", { changes: tarefa });
  const rs = await Promise.all(Array.from({ length: 6 }, () => p.enviar(e)));
  const textos = new Set(rs.map((r) => JSON.stringify(r.corpo.receipt)));
  expect(textos.size).toBe(1);
  a.relogio.avancar(DIA);
  expect(JSON.stringify((await p.enviar(e)).corpo.receipt)).toBe([...textos][0]);
  await contar();
  expect(await dias()).toHaveLength(1);
});

it("o recibo tem os mesmos campos com e sem a contagem", async () => {
  const p = await a.pessoa();
  const com = await p.comando("criarTarefa", { changes: tarefa });
  const semAcao = MODULOS.map((m) => ({
    ...m,
    comandos: Object.fromEntries(
      Object.entries(m.comandos).map(([n, c]) => [n, { ...c, acaoUtil: undefined }]),
    ),
  }));
  const api = criarApi({ ...a.fontes, modulos: semAcao as never });
  const r = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(p.envelope("criarTarefa", { changes: tarefa })),
    }),
  );
  const sem = (await r.json()) as { receipt: object };
  expect(Object.keys(sem.receipt).sort()).toEqual(Object.keys(com.corpo.receipt).sort());
  expect(JSON.stringify(com.corpo)).not.toMatch(/activity|serie|series/);
});

it("falha na contagem não derruba a ação da pessoa", async () => {
  const p = await a.pessoa();
  await a.comoAdmin(
    "ALTER TABLE activity_private.useful_activity ADD CONSTRAINT quebra CHECK (false) NOT VALID",
  );
  const r = await p.comando("criarTarefa", { changes: tarefa });
  expect([r.status, r.corpo.receipt?.result]).toEqual([200, "applied"]);
});

it("apuração em curso não faz a pessoa esperar; exclusão espera", async () => {
  const p = await a.pessoa();
  const q = await a.pessoa();
  await p.comando("criarTarefa", { changes: tarefa });
  await contar();
  let soltar = () => {};
  const presa = a.banco.comoExecutor(async (tx) => {
    await sql`SELECT activity_private.roll_up_active_people(${serie}, '2026-03-16'::date)`.execute(
      tx,
    );
    await new Promise<void>((ok) => {
      soltar = ok;
    });
  });
  await new Promise((ok) => setTimeout(ok, 300));
  const rs = await Promise.all([p, q].map((x) => x.comando("criarTarefa", { changes: tarefa })));
  expect(rs.map((r) => r.corpo.receipt.result)).toEqual(["applied", "applied"]);
  const nova = a.novoId();
  await a.comoAdmin(
    "INSERT INTO accounts(owner_id, timezone, created_at) VALUES ($1,'UTC',now())",
    [nova],
  );
  const erro = await a.banco
    .comoPessoa(nova as never, (tx) =>
      CONTA.dadosDaConta.excluir({
        banco: tx,
        titular: nova as never,
        fuso: fuso("UTC"),
        agora: a.relogio.agora(),
      }),
    )
    .then(
      () => "excluiu",
      (e) => (e as { code?: string }).code,
    );
  try {
    expect(erro).not.toBe("excluiu");
  } finally {
    soltar();
    await presa;
  }
}, 15_000);

it("agendador: só na hora da reserva; fora dela não publica; duas chamadas juntas dão o mesmo", async () => {
  const p = await a.pessoa();
  await p.comando("criarTarefa", { changes: tarefa });
  const segredo = "segredo-sintetico-do-agendador";
  const chamar = () =>
    criarExecutor(a.fontes).atender(
      new Request(ORIGEM, { headers: { authorization: `Bearer ${segredo}` } }),
      segredo,
    );
  const totais = () =>
    a.comoAdmin("SELECT * FROM activity_private.active_people_daily ORDER BY day");
  expect((await chamar()).status).toBe(204);
  expect(await totais()).toEqual([]);
  a.relogio.avancar(17 * 3_600_000 + 60_000); // 07h01 UTC do dia seguinte
  expect((await Promise.all([chamar(), chamar(), chamar()])).map((r) => r.status)).toEqual([
    204, 204, 204,
  ]);
  const antes = await totais();
  expect(antes.map((l) => (l as { active_people: number }).active_people)).toEqual([1, 1]);
  await chamar();
  expect(await totais()).toEqual(antes);
});
