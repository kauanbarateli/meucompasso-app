import type { Instante } from "@app/base/tempo";
import { calcularPessoasAtivas, definirAtividade, versaoDasAcoes } from "@app/servidor/atividade";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let a: Ambiente;
beforeEach(async () => {
  a = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterEach(() => a?.fechar());

const DIA = 86_400_000;
const INICIO = Date.parse("2026-01-01T00:00:00Z");
const dia = (n: number) => new Date(INICIO + n * DIA).toISOString().slice(0, 10);
const as7 = (n: number) =>
  new Date(INICIO + n * DIA + 7 * 3_600_000 + 60_000).toISOString() as Instante;
const S = (c: string) => c.repeat(64);

let semente = 7;
const acaso = () => {
  semente = (semente * 1103515245 + 12345) % 2147483648;
  return semente / 2147483648;
};
interface Pessoa {
  id: string;
  cadastro: number;
  acoes: { dia: number; chega: number }[];
  teste: boolean;
}

function sortear(quantas: number, ate: number): Pessoa[] {
  return Array.from({ length: quantas }, () => {
    const cadastro = Math.floor(acaso() * (ate - 40));
    const acoes: Pessoa["acoes"] = [];
    for (let d = cadastro; d < ate; d++) {
      if (acaso() > 0.12) continue;
      // Dois terços chegam no próprio dia, depois das 7h; o resto, até 60 dias depois.
      const atraso = acaso() < 0.66 ? 0 : Math.floor(acaso() * 60);
      acoes.push({ dia: d, chega: d + atraso });
    }
    return { id: a.novoId(), cadastro, acoes, teste: acaso() < 0.1 };
  });
}

/** A definição, escrita de novo sem olhar o SQL. Vê o que chegou até o dia `hoje`. */
function gabarito(pessoas: Pessoa[], hoje: number, d: number) {
  let ativos = 0,
    primeiras = 0,
    espera = 0,
    d1 = 0,
    d7 = 0;
  for (const p of pessoas) {
    if (p.teste) continue;
    const ds = new Set(p.acoes.filter((x) => x.chega <= hoje && x.dia <= hoje).map((x) => x.dia));
    if (!ds.size) continue;
    if ([...ds].some((x) => x <= d && x >= d - 29)) ativos++;
    const primeira = Math.min(...ds);
    if (primeira !== d) continue;
    primeiras++;
    espera += d - p.cadastro;
    if (ds.has(d + 1)) d1++;
    if (ds.has(d + 7)) d7++;
  }
  return [
    ativos,
    ...(primeiras >= 5 ? [primeiras, espera, d1, d7] : [null, null, null, null]),
  ].join("/");
}

async function cadastrar(pessoas: Pessoa[]) {
  await a.comoAdmin(
    `INSERT INTO accounts(owner_id, timezone, created_at)
     SELECT id, 'UTC', c::timestamptz FROM unnest($1::uuid[], $2::text[]) AS x(id, c)`,
    [pessoas.map((p) => p.id), pessoas.map((p) => `${dia(p.cadastro)}T00:00:00Z`)],
  );
  await a.comoAdmin(
    "INSERT INTO activity_private.test_accounts(owner_id) SELECT unnest($1::uuid[])",
    [pessoas.filter((p) => p.teste).map((p) => p.id)],
  );
}
/** Entrega às séries tudo o que chegou no dia `d`. */
async function chegar(pessoas: Pessoa[], d: number, series: string[]) {
  const linhas = pessoas.flatMap((p) =>
    p.acoes.filter((x) => x.chega === d).map((x) => [p.id, dia(x.dia)]),
  );
  for (const s of series) {
    await a.comoAdmin(
      `INSERT INTO activity_private.useful_activity(owner_id, day, series)
       SELECT id, d::date, $3 FROM unnest($1::uuid[], $2::text[]) AS x(id, d) ON CONFLICT DO NOTHING`,
      [linhas.map((l) => l[0]), linhas.map((l) => l[1]), s],
    );
  }
}
async function publicados(s: string) {
  const linhas = await a.comoAdmin<Record<string, number | string>>(
    `SELECT day::text AS d, active_people a, first_actions f, days_to_first w, returned_day_1 r1, returned_day_7 r7
     FROM activity_private.active_people_daily WHERE series = $1 ORDER BY day`,
    [s],
  );
  return new Map(linhas.map((l) => [l.d as string, [l.a, l.f, l.w, l.r1, l.r7].join("/")]));
}

it("diária, dupla, simultânea e com dias pulados dão o mesmo total da definição", async () => {
  const ATE = 170;
  const pessoas = sortear(60, ATE);
  await cadastrar(pessoas);
  const series = { diaria: S("a"), dupla: S("b"), pulada: S("c"), pausa: S("d") };
  for (let d = 0; d <= ATE; d++) {
    const agora = as7(d);
    await calcularPessoasAtivas(a.banco, series.diaria, agora);
    if (d % 3 === 0)
      await Promise.all([1, 2, 3].map(() => calcularPessoasAtivas(a.banco, series.dupla, agora)));
    if (d % 13 === 0 || d === ATE) await calcularPessoasAtivas(a.banco, series.pulada, agora);
    if (d <= 60 || d >= 140) await calcularPessoasAtivas(a.banco, series.pausa, agora); // parada de 80 dias
    await chegar(pessoas, d, Object.values(series));
  }
  await Promise.all(Object.values(series).map((s) => calcularPessoasAtivas(a.banco, s, as7(ATE))));
  const erros: Record<string, string[]> = {};
  for (const [nome, s] of Object.entries(series)) {
    const p = await publicados(s);
    erros[nome] = [];
    for (let d = 0; d <= ATE; d++) {
      const certo = gabarito(pessoas, ATE, d);
      const veio = p.get(dia(d));
      if (veio !== certo && !(veio === undefined && certo === "0////"))
        erros[nome].push(`${dia(d)} (${d}) publicado ${veio} certo ${certo}`);
    }
  }
  console.log(
    "MEDIDA diferenças",
    JSON.stringify(
      Object.fromEntries(Object.entries(erros).map(([k, v]) => [k, [v.length, ...v.slice(0, 6)]])),
      null,
      1,
    ),
  );
  expect(erros.diaria).toEqual([]);
  expect(erros.dupla).toEqual([]);
  expect(erros.pulada).toEqual([]);
  expect(erros.pausa).toEqual([]);
}, 60_000);

it("integrar um módulo com ação nova não zera a contagem das pessoas que já estavam ativas", async () => {
  const atual = versaoDasAcoes(MODULOS) as string;
  for (let i = 0; i < 3; i++) {
    const p = await a.pessoa();
    await p.comando("criarTarefa", {
      changes: { title: { next: "x" }, description: { next: "" }, due_on: { next: null } },
    });
  }
  expect((await calcularPessoasAtivas(a.banco, atual, a.relogio.agora())).ativos).toBe(3);
  const criarTarefa = tarefasNoServidor.comandos.criarTarefa;
  if (!criarTarefa) throw new Error("Comando criarTarefa ausente.");
  const comNota = definirAtividade([
    ...MODULOS,
    { ...tarefasNoServidor, id: "notas-sinteticas", comandos: { criarNota: criarTarefa } },
  ]);
  if (!comNota) throw new Error("Lista de ações ausente.");
  a.relogio.avancar(DIA);
  expect(
    (await calcularPessoasAtivas(a.banco, comNota.versao, a.relogio.agora(), comNota.comandos))
      .ativos,
  ).toBe(3);
});
