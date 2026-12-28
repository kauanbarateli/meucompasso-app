// Sondas da revisão de MC09-02 e MC09-03 (commit 3bcb4fd5). Só dados sintéticos.
// Destino: apps/web/tests/conexoes/sonda-mc09-02.banco.test.ts
// Comando: pnpm vitest run --project banco --reporter=default apps/web/tests/conexoes/sonda-mc09-02.banco.test.ts
// Esperado em 3bcb4fd5: P1, P2, P3 e P4 vermelhas (defeitos); P0, P5, P6 e P7 verdes (proteções).
import type { Id } from "@app/base/identificadores";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { respostaEventosDoGoogle } from "@app/conexoes/contrato";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const GOOGLE = "google";
const MIN = 60_000;
const DIA = 24 * 60 * MIN;
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
let eventos: Record<string, unknown>[];
let interceptar: ((pedido: Request) => Response | null) | null;

const doDia = (id: string) => ({
  id,
  summary: `Evento ${id}`,
  start: { date: "2026-10-01" },
  end: { date: "2026-10-02" },
});

beforeEach(async () => {
  eventos = ["e1", "e2", "e3"].map(doDia);
  interceptar = null;
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [{ id: "agenda", nome: "Agenda" }],
    eventos: () => eventos,
    tamanhoPagina: 2500,
  });
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(google, async (pedido) => {
      const deEventos = new URL(pedido.url).pathname.endsWith("/events");
      return (deEventos && interceptar?.(pedido)) || google.transportar(pedido);
    }),
  ]);
});
afterEach(() => bancada?.fechar());

const sql = (texto: string, valores: unknown[]) =>
  bancada.ambiente.comoAdmin<Record<string, unknown>>(texto, valores);

async function comandar(pessoa: Pessoa, id: Id, command: string, versao: number, changes: object) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: id,
        command,
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes,
      }),
    }),
  );
  return (await resposta.json()).receipt;
}

/** Liga a conta e marca o calendário. A primeira leitura dos eventos fica na fila, sem rodar. */
async function ligar(pessoa: Pessoa, identidade: string) {
  const endereco = await bancada.abrir(pessoa, GOOGLE);
  const { conexao } = await bancada.concluir(
    pessoa,
    GOOGLE,
    google.decidir(endereco, { conta: conta(identidade) }),
  );
  if (!conexao) throw new Error("Faltou a conexão.");
  await bancada.executor.executar();
  const [linha] = await sql("SELECT id FROM google_calendars WHERE owner_id=$1", [pessoa.titular]);
  const calendario = linha?.id as Id;
  expect(
    await comandar(pessoa, calendario, "escolherCalendarioDoGoogle", 1, {
      visible: { seen: false, next: true },
    }),
  ).toMatchObject({ result: "applied" });
  return { conexao, calendario };
}

async function lerEventos(pessoa: Pessoa, conexao: Id, atualizar = false) {
  const url = new URL("http://localhost:3000/api/v1/consultas/eventosDoGoogle");
  url.searchParams.set("conexao", conexao);
  if (atualizar) url.searchParams.set("atualizar", "true");
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  expect(resposta.status).toBe(200);
  return z.object({ data: respostaEventosDoGoogle }).parse(await resposta.json()).data;
}

const guardados = async (pessoa: Pessoa) =>
  (
    await sql("SELECT external_id FROM google_events WHERE owner_id=$1 ORDER BY external_id", [
      pessoa.titular,
    ])
  ).map((linha) => linha.external_id as string);

const trabalhos = (pessoa: Pessoa, calendario: Id) =>
  sql(
    `SELECT status, attempts, error_type, error_code, duration_ms, run_at FROM jobs
      WHERE owner_id=$1 AND connection_id=$2 AND entity_type='sincronizarEventosDoGoogle'
      ORDER BY created_at, id`,
    [pessoa.titular, calendario],
  );

const contarEventos = async (pessoa: Pessoa) =>
  Number(
    (
      await sql("SELECT count(*) AS total FROM google_events WHERE owner_id=$1", [pessoa.titular])
    )[0]?.total,
  );

it("P0 mede quanto custa gravar mil eventos na primeira carga", async () => {
  eventos = Array.from({ length: 1_000 }, (_, i) => doDia(`m${i}`));
  const p = await bancada.pessoa();
  const { calendario } = await ligar(p, "g-a");
  await bancada.executor.executar();
  console.log("P0 1.000 eventos:", await contarEventos(p), await trabalhos(p, calendario));
  expect(await contarEventos(p)).toBe(1_000);
}, 60_000);

it("P1 um calendário grande termina a primeira carga", async () => {
  eventos = Array.from({ length: 10_000 }, (_, i) => doDia(`g${i}`));
  const p = await bancada.pessoa();
  const { calendario } = await ligar(p, "g-a");
  // Quatro tentativas, nas esperas da fila. Da oitava em diante o trabalho fica em falha.
  for (const espera of [1, 5, 15, 0]) {
    await bancada.executor.executar();
    if (await contarEventos(p)) break;
    bancada.ambiente.relogio.avancar(espera * MIN);
  }
  // error_code 25P04 é transaction_timeout. TempoEsgotado/FalhaDoProvedor sairia em registros.
  console.log("P1 10.000 eventos:", await contarEventos(p), await trabalhos(p, calendario));
  console.log("P1 na tela:", (await bancada.contas(p)).conexoes[0]?.situacao);
  expect(await contarEventos(p)).toBe(10_000);
}, 180_000);

it("P2 a limpeza não apaga ocorrência que mudou de horário para dia inteiro e está na janela", async () => {
  eventos = [
    {
      id: "serie",
      summary: "Série",
      start: { dateTime: "2025-02-10T09:00:00-03:00", timeZone: "America/Sao_Paulo" },
      end: { dateTime: "2025-02-10T10:00:00-03:00", timeZone: "America/Sao_Paulo" },
      recurrence: ["RRULE:FREQ=YEARLY"],
    },
    {
      id: "movida",
      summary: "Ocorrência remarcada",
      recurringEventId: "serie",
      originalStartTime: { dateTime: "2025-02-10T09:00:00-03:00", timeZone: "America/Sao_Paulo" },
      start: { date: "2026-10-10" },
      end: { date: "2026-10-11" },
    },
  ];
  const p = await bancada.pessoa();
  await ligar(p, "g-a");
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual(["movida", "serie"]);
  await bancada.executor.limpar();
  // A leitura seguinte usa o cursor, e o Google não repete o que não mudou.
  bancada.ambiente.relogio.avancar(6 * 60 * MIN);
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual(["movida", "serie"]);
});

it("P3 um evento com fuso que o Node não conhece não prende os outros do calendário", async () => {
  eventos = [
    doDia("bom"),
    {
      id: "fuso-estranho",
      summary: "Importado",
      start: { dateTime: "2026-10-01T09:00:00-03:00", timeZone: "GMT-03:00" },
      end: { dateTime: "2026-10-01T10:00:00-03:00", timeZone: "GMT-03:00" },
    },
  ];
  const p = await bancada.pessoa();
  await ligar(p, "g-a");
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual(["bom"]);
  expect(bancada.registros).toContainEqual(
    expect.objectContaining({ codigo: "evento_fuso_nao_reconhecido", contagem: 1 }),
  );
});

it("usa o fuso do calendário quando o fuso do evento é desconhecido", async () => {
  const p = await bancada.pessoa();
  await ligar(p, "g-a");
  interceptar = () =>
    Response.json({
      timeZone: "America/Sao_Paulo",
      nextSyncToken: "cursor-sintetico",
      items: [
        {
          id: "com-fallback",
          start: { dateTime: "2026-10-01T09:00:00-03:00", timeZone: "GMT-03:00" },
          end: { dateTime: "2026-10-01T10:00:00-03:00", timeZone: "GMT-03:00" },
        },
      ],
    });
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual(["com-fallback"]);
  const linhas = await sql("SELECT start_zone, end_zone FROM google_events WHERE owner_id=$1", [
    p.titular,
  ]);
  expect(linhas).toMatchObject([
    { start_zone: "America/Sao_Paulo", end_zone: "America/Sao_Paulo" },
  ]);
});

it("não publica páginas parciais e retoma depois de uma falha", async () => {
  const p = await bancada.pessoa();
  const { calendario } = await ligar(p, "g-a");
  let pedidos = 0;
  interceptar = () => {
    pedidos += 1;
    if (pedidos === 1)
      return Response.json({ items: [doDia("pagina-um")], nextPageToken: "pagina-2" });
    if (pedidos === 2) return new Response(null, { status: 503 });
    return Response.json({ items: [doDia("pagina-dois")], nextSyncToken: "fim" });
  };
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual([]);
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual([]);
  bancada.ambiente.relogio.avancar(MIN);
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual(["pagina-dois", "pagina-um"]);
  expect(pedidos).toBe(3);
  expect(
    await sql("SELECT count(*) AS n FROM google_event_loads WHERE owner_id=$1 AND calendar_id=$2", [
      p.titular,
      calendario,
    ]),
  ).toMatchObject([{ n: "0" }]);
});

it("P4 abrir a tela não fura a espera depois de o Google pedir para ir mais devagar", async () => {
  const p = await bancada.pessoa();
  const { conexao, calendario } = await ligar(p, "g-a");
  interceptar = () => new Response(null, { status: 429 });
  for (const espera of [1, 5, 15]) {
    await bancada.executor.executar();
    bancada.ambiente.relogio.avancar(espera * MIN);
  }
  await bancada.executor.executar();
  const pendente = async () =>
    (await trabalhos(p, calendario)).find((linha) => linha.status === "pending")?.run_at as Date;
  const antes = await pendente();
  await lerEventos(p, conexao);
  await lerEventos(p, conexao, true);
  expect((await pendente()).toISOString()).toBe(antes.toISOString());
});

it("P5 trinta dias sem autorização apagam os eventos e a escolha volta ao reconectar", async () => {
  const p = await bancada.pessoa();
  const { conexao } = await ligar(p, "g-a");
  await bancada.executor.executar();
  expect(await guardados(p)).toHaveLength(3);
  google.perder("g-a", "expirada");
  bancada.ambiente.relogio.avancar(59 * MIN);
  await bancada.executor.executar();
  await bancada.executor.executar();
  expect((await bancada.contas(p)).conexoes[0]?.situacao).toBe("precisa_reconectar");
  bancada.ambiente.relogio.avancar(29 * DIA);
  await bancada.executor.executar();
  expect(await guardados(p)).toHaveLength(3);
  bancada.ambiente.relogio.avancar(2 * DIA);
  await bancada.executor.executar();
  expect(await guardados(p)).toEqual([]);
  const refeita = await p.entrarDeNovo();
  const endereco = await bancada.abrir(refeita, GOOGLE, conexao);
  await bancada.concluir(refeita, GOOGLE, google.decidir(endereco, { conta: conta("g-a") }));
  await bancada.executor.executar();
  await bancada.executor.executar();
  expect(await guardados(p)).toHaveLength(3);
});

it("P6 a mesma conta Google em duas pessoas mantém cópias separadas quando uma desconecta", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const deA = await ligar(a, "g-comum");
  const deB = await ligar(b, "g-comum");
  await bancada.executor.executar();
  expect(await lerEventos(a, deA.conexao)).toHaveLength(3);
  expect(await lerEventos(a, deB.conexao)).toEqual([]);
  expect(
    await comandar(a, deB.calendario, "escolherCalendarioDoGoogle", 2, {
      visible: { seen: true, next: false },
    }),
  ).toMatchObject({ result: "rejected" });
  const versao = (await bancada.contas(a)).conexoes[0]?.version as number;
  expect(
    await comandar(a, deA.conexao, "desconectarServico", versao, {
      connected: { seen: true, next: false },
    }),
  ).toMatchObject({ result: "applied" });
  expect(await guardados(a)).toEqual([]);
  expect(await guardados(b)).toHaveLength(3);
  expect(JSON.stringify(bancada.registros)).not.toMatch(/Evento|exemplo\.invalid|g-comum|agenda"/);
});

it("P7 cursor vencido com a recarga pela metade conserva a cópia e o ponto anteriores", async () => {
  const p = await bancada.pessoa();
  const { conexao, calendario } = await ligar(p, "g-a");
  // Com leitura recente, a conferência seguinte fica a quinze minutos, com o mesmo acesso.
  await lerEventos(p, conexao);
  await bancada.executor.executar();
  await sql("UPDATE google_calendars SET sync_cursor='vencido' WHERE owner_id=$1 AND id=$2", [
    p.titular,
    calendario,
  ]);
  eventos = [doDia("novo")];
  let chamadas = 0;
  interceptar = () => {
    chamadas += 1;
    // A primeira recebe o 410 do simulador; a recarga devolve uma página e cai na segunda.
    if (chamadas === 2) return Response.json({ items: [doDia("meio")], nextPageToken: "seguinte" });
    return chamadas === 3 ? new Response(null, { status: 503 }) : null;
  };
  bancada.ambiente.relogio.avancar(15 * MIN);
  for (let i = 0; i < 3 && chamadas < 3; i += 1) await bancada.executor.executar();
  expect(chamadas).toBeGreaterThanOrEqual(3);
  expect(await guardados(p)).toEqual(["e1", "e2", "e3"]);
  expect(
    await sql("SELECT sync_cursor FROM google_calendars WHERE owner_id=$1 AND id=$2", [
      p.titular,
      calendario,
    ]),
  ).toEqual([{ sync_cursor: "vencido" }]);
});
