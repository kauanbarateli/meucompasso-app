import { expandirSerie } from "@app/agenda/dominio";
import type { Id } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { eventosGoogleParaAgenda, provedorDoGoogle } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const trabalhosAgendados = z.array(z.object({ run_at: z.date() }));

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
let eventos: Record<string, unknown>[];
let falharNaTerceiraPagina: boolean;
let chamadas: number;
let bloquearEventos: Promise<void> | null;
let chegouNoGoogle: (() => void) | null;
let instancias: Record<string, Record<string, unknown>[] | null>;
let consultasDeInstancias: string[];

beforeEach(async () => {
  eventos = [1, 2, 3].map((i) => ({
    id: `e${i}`,
    summary: `Evento ${i}`,
    start: { date: "2026-10-01" },
    end: { date: "2026-10-02" },
  }));
  falharNaTerceiraPagina = false;
  chamadas = 0;
  bloquearEventos = null;
  chegouNoGoogle = null;
  instancias = {};
  consultasDeInstancias = [];
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [{ id: "agenda", nome: "Agenda" }],
    eventos: () => eventos,
    instancias: (_identidade, _calendario, serie) => {
      consultasDeInstancias.push(serie);
      return instancias[serie] ?? null;
    },
    tamanhoPagina: 1,
  });
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(google, async (pedido) => {
      if (new URL(pedido.url).pathname.endsWith("/events")) {
        chamadas += 1;
        if (bloquearEventos) {
          chegouNoGoogle?.();
          await bloquearEventos;
        }
        if (falharNaTerceiraPagina && chamadas === 3) return new Response(null, { status: 503 });
      }
      return google.transportar(pedido);
    }),
  ]);
});
afterEach(() => bancada?.fechar());

async function conectar(pessoa: Pessoa, identidade = "conta-sintetica") {
  const url = await bancada.abrir(pessoa, "google");
  const { conexao } = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(url, { conta: conta(identidade) }),
  );
  if (!conexao) throw new Error("Faltou a conexão.");
  await bancada.executor.executar();
  const calendario = (
    await bancada.ambiente.comoAdmin("SELECT id FROM google_calendars WHERE owner_id = $1", [
      pessoa.titular,
    ])
  )[0]?.id as Id;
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
        entity_id: calendario,
        command: "escolherCalendarioDoGoogle",
        after: null,
        observed_version: 1,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { visible: { seen: false, next: true } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
  await lerEventos(pessoa, conexao);
  return { conexao, calendario };
}

it("não publica nem avança cursor se a terceira página falha", async () => {
  const pessoa = await bancada.pessoa();
  const { calendario } = await conectar(pessoa);
  falharNaTerceiraPagina = true;
  await bancada.executor.executar();
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT sync_cursor FROM google_calendars WHERE owner_id=$1 AND id=$2",
      [pessoa.titular, calendario],
    ),
  ).toEqual([{ sync_cursor: null }]);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [
      pessoa.titular,
    ]),
  ).toEqual([]);
  falharNaTerceiraPagina = false;
  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.executar();
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [
      pessoa.titular,
    ]),
  ).toHaveLength(3);
});

it("cursor vencido reconstrói só o calendário e conserva a data civil", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const { calendario } = await conectar(pessoa);
  await bancada.executor.executar();
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [
      outra.titular,
    ]),
  ).toEqual([]);
  await bancada.ambiente.comoAdmin(
    "UPDATE google_calendars SET sync_cursor='vencido' WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, calendario],
  );
  eventos = [
    { id: "novo", summary: "Novo", start: { date: "2026-10-10" }, end: { date: "2026-10-11" } },
  ];
  bancada.ambiente.relogio.avancar(15 * 60_000);
  await bancada.executor.executar();
  const linhas = await bancada.ambiente.comoAdmin(
    "SELECT external_id, start_day::text, start_at FROM google_events WHERE owner_id=$1",
    [pessoa.titular],
  );
  expect(linhas).toEqual([{ external_id: "novo", start_day: "2026-10-10", start_at: null }]);
});

it("conserva regra, ocorrência movida e cancelamento de uma série", async () => {
  eventos = [
    {
      id: "serie",
      summary: "Série",
      start: { dateTime: "2026-10-01T09:00:00-03:00", timeZone: "America/Sao_Paulo" },
      end: { dateTime: "2026-10-01T10:00:00-03:00", timeZone: "America/Sao_Paulo" },
      recurrence: ["RRULE:FREQ=WEEKLY"],
    },
    {
      id: "movida",
      recurringEventId: "serie",
      originalStartTime: { dateTime: "2026-10-08T09:00:00-03:00", timeZone: "America/Sao_Paulo" },
      start: { dateTime: "2026-10-08T11:00:00-03:00", timeZone: "America/Sao_Paulo" },
      end: { dateTime: "2026-10-08T12:00:00-03:00", timeZone: "America/Sao_Paulo" },
    },
    {
      id: "cancelada",
      status: "cancelled",
      recurringEventId: "serie",
      originalStartTime: { date: "2026-10-15" },
    },
  ];
  const pessoa = await bancada.pessoa();
  await conectar(pessoa);
  await bancada.executor.executar();
  const linhas = await bancada.ambiente.comoAdmin(
    "SELECT external_id, series_id, original_start, cancelled, recurrence, start_zone FROM google_events WHERE owner_id=$1 ORDER BY external_id",
    [pessoa.titular],
  );
  expect(linhas).toMatchObject([
    {
      external_id: "cancelada",
      series_id: "serie",
      original_start: { date: "2026-10-15" },
      cancelled: true,
    },
    {
      external_id: "movida",
      series_id: "serie",
      start_zone: "America/Sao_Paulo",
      cancelled: false,
    },
    { external_id: "serie", recurrence: ["RRULE:FREQ=WEEKLY"] },
  ]);
});

it("a limpeza diária apaga eventos que saíram da janela da própria conta", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const { calendario } = await conectar(pessoa);
  await bancada.executor.executar();
  await bancada.ambiente.comoAdmin(
    "INSERT INTO google_events(owner_id,id,calendar_id,external_id,start_day,end_day,changed_at) VALUES ($1,$2,$3,'antigo','2020-01-01','2020-01-02',now())",
    [pessoa.titular, bancada.ambiente.novoId(), calendario],
  );
  await bancada.ambiente.comoAdmin(
    "INSERT INTO google_events(owner_id,id,calendar_id,external_id,start_at,end_at,changed_at) VALUES ($1,$2,$3,'limite','2025-03-16T13:00:00Z','2025-03-16T14:00:00Z',now())",
    [pessoa.titular, bancada.ambiente.novoId(), calendario],
  );
  await bancada.executor.limpar();
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT external_id FROM google_events WHERE owner_id=$1 ORDER BY external_id",
      [pessoa.titular],
    ),
  ).toEqual([
    { external_id: "e1" },
    { external_id: "e2" },
    { external_id: "e3" },
    { external_id: "limite" },
  ]);
  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.limpar();
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT external_id FROM google_events WHERE owner_id=$1 AND external_id='limite'",
      [pessoa.titular],
    ),
  ).toEqual([]);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [
      outra.titular,
    ]),
  ).toEqual([]);
});

it("exporta e exclui os eventos somente do titular", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  await conectar(a, "conta-a");
  await conectar(b, "conta-b");
  await bancada.executor.executar();
  const naConta = <T>(pessoa: Pessoa, fazer: (contexto: Contexto) => Promise<T>) =>
    bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      fazer({
        banco,
        titular: pessoa.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      }),
    );
  const exportado = await naConta(a, bancada.conexoes.modulo.dadosDaConta.exportar);
  expect(exportado).toMatchObject({
    eventos_google: expect.arrayContaining([
      expect.objectContaining({
        title: "Evento 1",
        start_day: "2026-10-01",
        end_day: "2026-10-02",
      }),
    ]),
  });
  const parte = bancada.conexoes.modulo.dadosDaConta.partes?.find(
    (item) => item.tipo === "eventos_google",
  );
  if (!parte) throw new Error("Faltou a parte paginada dos eventos.");
  const pagina = await naConta(a, (contexto) => parte.ler(contexto, null, 100));
  expect(pagina.linhas).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: "Evento 1",
        start_day: "2026-10-01",
        end_day: "2026-10-02",
      }),
    ]),
  );
  expect(await naConta(b, (contexto) => parte.contar(contexto))).toBe(3);
  const idsDeB = await bancada.ambiente.comoAdmin(
    "SELECT id FROM google_events WHERE owner_id=$1",
    [b.titular],
  );
  expect(idsDeB).toHaveLength(3);
  for (const linha of idsDeB) expect(JSON.stringify(exportado)).not.toContain(linha.id);
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(false);
  await bancada.executor.executar();
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(true);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [a.titular]),
  ).toEqual([]);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [b.titular]),
  ).toHaveLength(3);
});

it("descarta resposta em curso quando a Agenda é desligada", async () => {
  const pessoa = await bancada.pessoa();
  const { conexao } = await conectar(pessoa);
  let liberar = () => {};
  let avisar = () => {};
  bloquearEventos = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const chegou = new Promise<void>((resolve) => {
    avisar = resolve;
  });
  chegouNoGoogle = avisar;
  const passo = bancada.executor.executar();
  await chegou;
  const versao = (await bancada.contas(pessoa)).conexoes.find(
    (item) => item.id === conexao,
  )?.version;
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
        entity_id: conexao,
        command: "desligarAgendaDoGoogle",
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { agenda_enabled: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
  bloquearEventos = null;
  liberar();
  await passo;
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1", [
      pessoa.titular,
    ]),
  ).toEqual([]);
  expect(google.chamadas.revogar).toBe(0);
});

it("retoma a carga completa se o cursor é reiniciado durante uma leitura", async () => {
  const pessoa = await bancada.pessoa();
  const { conexao, calendario } = await conectar(pessoa);
  await bancada.executor.executar();
  eventos = [
    {
      id: "detalhes",
      iCalUID: "convite-comum",
      start: { date: "2026-10-01" },
      end: { date: "2026-10-02" },
    },
  ];
  bancada.ambiente.relogio.avancar(15 * 60_000);
  let liberar = () => {};
  let avisar = () => {};
  bloquearEventos = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const chegou = new Promise<void>((resolve) => {
    avisar = resolve;
  });
  chegouNoGoogle = avisar;
  const passo = bancada.executor.executar();
  await chegou;
  await bancada.ambiente.comoAdmin(
    "UPDATE google_calendars SET sync_cursor=NULL, synced_at=NULL WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, calendario],
  );
  bloquearEventos = null;
  liberar();
  await passo;
  await bancada.executor.executar();
  expect(await lerEventos(pessoa, conexao)).toMatchObject([{ ical_uid: "convite-comum" }]);
});

it("não guarda evento que já está fora da janela inicial", async () => {
  eventos = [
    { id: "antigo", summary: "Antigo", start: { date: "2020-01-01" }, end: { date: "2020-01-02" } },
    { id: "futuro", summary: "Futuro", start: { date: "2027-01-01" }, end: { date: "2027-01-02" } },
  ];
  const pessoa = await bancada.pessoa();
  await conectar(pessoa);
  await bancada.executor.executar();
  expect(
    await bancada.ambiente.comoAdmin("SELECT external_id FROM google_events WHERE owner_id=$1", [
      pessoa.titular,
    ]),
  ).toEqual([{ external_id: "futuro" }]);
});

it("uma conta revogada para de consultar enquanto a outra continua", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const deA = await conectar(a, "conta-a");
  const deB = await conectar(b, "conta-b");
  await bancada.executor.executar();
  google.perder("conta-a", "revogada");
  eventos = [
    { id: "novo", summary: "Novo", start: { date: "2026-10-10" }, end: { date: "2026-10-11" } },
  ];
  bancada.ambiente.relogio.avancar(15 * 60_000);
  await bancada.executor.executar();
  expect((await bancada.contas(a)).conexoes[0]?.situacao).toBe("precisa_reconectar");
  expect((await bancada.contas(b)).conexoes[0]?.situacao).toBe("conectado");
  // O pedido seguinte não entrega a cópia revogada; a outra conta ainda a lê.
  expect(await lerEventos(a, deA.conexao)).toEqual([]);
  expect(await lerEventos(b, deB.conexao)).toMatchObject([{ title: "Novo" }]);
  expect(
    await bancada.ambiente.comoAdmin("SELECT external_id FROM google_events WHERE owner_id=$1", [
      b.titular,
    ]),
  ).toEqual([{ external_id: "novo" }]);
});

it("consulta séries com COUNT e conserva exceção movida e resultados incertos", async () => {
  const serie = (id: string, regra: string) => ({
    id,
    summary: id,
    start: { date: "2020-01-01" },
    end: { date: "2020-01-02" },
    recurrence: [regra],
  });
  eventos = [
    serie("antes", "RRULE:FREQ=YEARLY;COUNT=3"),
    serie("dia", "RRULE:FREQ=YEARLY;COUNT=6"),
    serie("depois", "RRULE:FREQ=YEARLY;COUNT=7"),
    serie("exato", "RRULE:FREQ=YEARLY;COUNT=7"),
    serie("falha", "RRULE:FREQ=YEARLY;COUNT=8"),
    serie("until", "RRULE:FREQ=YEARLY;UNTIL=20240101"),
    {
      id: "movida",
      recurringEventId: "antes",
      originalStartTime: { date: "2020-01-01" },
      start: { date: "2026-10-10" },
      end: { date: "2026-10-11" },
    },
    {
      id: "movida-para-fora",
      recurringEventId: "dia",
      originalStartTime: { date: "2026-10-20" },
      start: { date: "2020-01-01" },
      end: { date: "2020-01-02" },
    },
  ];
  instancias = {
    antes: [{ start: { date: "2025-03-15" }, end: { date: "2025-03-16" } }],
    dia: [{ start: { date: "2025-03-16" }, end: { date: "2025-03-17" } }],
    depois: [{ start: { date: "2025-03-17" }, end: { date: "2025-03-18" } }],
    exato: [
      {
        start: { dateTime: "2025-03-16T13:00:00Z" },
        end: { dateTime: "2025-03-16T14:00:00Z", timeZone: "UTC" },
      },
    ],
    falha: null,
  };
  const pessoa = await bancada.pessoa();
  await conectar(pessoa);
  await bancada.executor.executar();
  await bancada.executor.limpar();
  await bancada.executor.executar();
  const linhas = await bancada.ambiente.comoAdmin(
    "SELECT external_id, next_retention_check::text FROM google_events WHERE owner_id=$1 ORDER BY external_id",
    [pessoa.titular],
  );
  expect(linhas).toEqual([
    { external_id: "depois", next_retention_check: "2026-03-18" },
    { external_id: "dia", next_retention_check: "2026-03-17" },
    { external_id: "exato", next_retention_check: "2026-03-16" },
    { external_id: "falha", next_retention_check: null },
    { external_id: "movida", next_retention_check: null },
  ]);
  expect(consultasDeInstancias).not.toContain("until");
  expect(consultasDeInstancias).toEqual(
    expect.arrayContaining(["antes", "dia", "depois", "exato", "falha"]),
  );
  consultasDeInstancias = [];
  await bancada.executor.limpar();
  await bancada.executor.executar();
  expect(consultasDeInstancias.sort()).toEqual(["exato", "falha"]);
});

async function lerEventos(pessoa: Pessoa, conexao: Id) {
  const url = new URL("http://localhost:3000/api/v1/consultas/eventosDoGoogle");
  url.searchParams.set("conexao", conexao);
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()).data as { title: string | null }[];
}

it("consulta eventos durante a pausa sem registrar leitura nem agendar trabalho", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const { conexao } = await conectar(pessoa);
  await bancada.executor.executar();
  const antes = await bancada.ambiente.comoAdmin(
    "SELECT events_read_at FROM connections WHERE id = $1",
    [conexao],
  );
  const trabalhos = await bancada.ambiente.comoAdmin(
    "SELECT id, run_at, status FROM jobs ORDER BY id",
  );
  await bancada.ambiente.comoAdmin(
    "UPDATE recovery.copy_control SET configured = true, protection_enabled = true; UPDATE recovery.changes SET recorded_at = clock_timestamp() - interval '55 minutes'",
  );
  expect(await lerEventos(pessoa, conexao)).toHaveLength(3);
  expect(await lerEventos(outra, conexao)).toEqual([]);
  expect(
    await bancada.ambiente.comoAdmin("SELECT events_read_at FROM connections WHERE id = $1", [
      conexao,
    ]),
  ).toEqual(antes);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id, run_at, status FROM jobs ORDER BY id"),
  ).toEqual(trabalhos);
});

it("ler a cópia adia o registro por dez minutos e adianta sem duplicar uma conferência atrasada", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const { conexao, calendario } = await conectar(pessoa);
  await bancada.executor.executar();
  bancada.ambiente.relogio.avancar(20 * 60_000);
  const distante = new Date(
    Date.parse(bancada.ambiente.relogio.agora()) + 60 * 60_000,
  ).toISOString();
  await bancada.ambiente.comoAdmin(
    "UPDATE jobs SET run_at=$3 WHERE owner_id=$1 AND connection_id=$2 AND entity_type='sincronizarEventosDoGoogle' AND status='pending'",
    [pessoa.titular, calendario, distante],
  );
  expect(await lerEventos(outra, conexao)).toEqual([]);
  expect(await lerEventos(pessoa, conexao)).toHaveLength(3);
  const registros = async () =>
    bancada.ambiente.comoAdmin(
      "SELECT events_read_at FROM connections WHERE owner_id=$1 AND id=$2",
      [pessoa.titular, conexao],
    );
  const primeiraLeitura = await registros();
  const parte = bancada.conexoes.modulo.dadosDaConta.partes?.find(
    (item) => item.tipo === "conexoes",
  );
  if (!parte) throw new Error("Faltou a parte das conexões.");
  const copia = await bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    parte.ler(
      {
        banco,
        titular: pessoa.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      },
      null,
      20,
    ),
  );
  expect(JSON.stringify(copia)).not.toContain("events_read_at");
  const pendentes = async () =>
    trabalhosAgendados.parse(
      await bancada.ambiente.comoAdmin(
        "SELECT run_at FROM jobs WHERE owner_id=$1 AND connection_id=$2 AND entity_type='sincronizarEventosDoGoogle' AND status='pending'",
        [pessoa.titular, calendario],
      ),
    );
  expect(await pendentes()).toHaveLength(1);
  expect((await pendentes())[0]?.run_at.toISOString()).toBe(bancada.ambiente.relogio.agora());
  bancada.ambiente.relogio.avancar(5 * 60_000);
  await lerEventos(pessoa, conexao);
  expect(await registros()).toEqual(primeiraLeitura);
  expect(await pendentes()).toHaveLength(1);
  bancada.ambiente.relogio.avancar(5 * 60_000);
  await lerEventos(pessoa, conexao);
  expect(await registros()).not.toEqual(primeiraLeitura);
});

it.each([
  [29, 15],
  [30, 60],
  [23 * 60, 60],
  [24 * 60, 360],
  [null, 360],
])("ajusta a próxima conferência com leitura há %s minutos", async (idade, espera) => {
  const pessoa = await bancada.pessoa();
  const { conexao, calendario } = await conectar(pessoa);
  const agora = bancada.ambiente.relogio.agora();
  const leitura =
    idade === null ? null : new Date(Date.parse(agora) - idade * 60_000).toISOString();
  await bancada.ambiente.comoAdmin(
    "UPDATE connections SET events_read_at=$3 WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, conexao, leitura],
  );
  await bancada.executor.executar();
  const trabalhos = trabalhosAgendados.parse(
    await bancada.ambiente.comoAdmin(
      "SELECT run_at FROM jobs WHERE owner_id=$1 AND connection_id=$2 AND entity_type='sincronizarEventosDoGoogle' AND status='pending'",
      [pessoa.titular, calendario],
    ),
  );
  expect(trabalhos).toHaveLength(1);
  expect(trabalhos[0]?.run_at.toISOString()).toBe(
    new Date(Date.parse(agora) + espera * 60_000).toISOString(),
  );
});

it("ler enquanto o trabalho está em curso não cria outra posse", async () => {
  const pessoa = await bancada.pessoa();
  const { conexao, calendario } = await conectar(pessoa);
  let liberar = () => {};
  let avisar = () => {};
  bloquearEventos = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const chegou = new Promise<void>((resolve) => {
    avisar = resolve;
  });
  chegouNoGoogle = avisar;
  const passo = bancada.executor.executar();
  await chegou;
  expect(await lerEventos(pessoa, conexao)).toEqual([]);
  const vivos = await bancada.ambiente.comoAdmin(
    "SELECT status FROM jobs WHERE owner_id=$1 AND connection_id=$2 AND entity_type='sincronizarEventosDoGoogle' AND status IN ('pending','running')",
    [pessoa.titular, calendario],
  );
  expect(vivos).toEqual([{ status: "running" }]);
  bloquearEventos = null;
  liberar();
  await passo;
});

it("guarda detalhes mínimos do convite somente para o titular e os inclui na cópia", async () => {
  eventos = [
    {
      id: "detalhe-sintetico",
      iCalUID: "convite-comum",
      summary: "Encontro sintético",
      start: { date: "2026-10-01" },
      end: { date: "2026-10-02" },
      originalStartTime: { date: "2026-09-30" },
      location: "Sala sintética",
      hangoutLink: "https://reuniao.exemplo.invalid/sala",
      attendeesOmitted: true,
      attendees: [
        { self: true, email: "proprio@exemplo.invalid", responseStatus: "accepted" },
        {
          displayName: "Pessoa sintética",
          email: "pessoa@exemplo.invalid",
          responseStatus: "tentative",
          comment: "não guardar",
        },
      ],
    },
  ];
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const { conexao } = await conectar(a);
  await bancada.executor.executar();
  const detalhes = {
    ical_uid: "convite-comum",
    location: "Sala sintética",
    meeting_url: "https://reuniao.exemplo.invalid/sala",
    attendees_incomplete: true,
    self_response: "accepted",
    attendees: [
      { name: "Pessoa sintética", email: "pessoa@exemplo.invalid", response: "tentative" },
    ],
    original_start: { date: "2026-09-30" },
  };
  expect(await lerEventos(a, conexao)).toMatchObject([detalhes]);
  expect(await lerEventos(b, conexao)).toEqual([]);
  const lerNaAgenda = (pessoa: Pessoa, capacidade: boolean) =>
    bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      eventosGoogleParaAgenda(
        {
          banco,
          titular: pessoa.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: bancada.ambiente.relogio.agora(),
          temCapacidade: (nome) => capacidade && nome === "agenda.detalhes",
        },
        {
          desde: instante("2026-09-01T00:00:00Z"),
          ate: instante("2026-11-01T00:00:00Z"),
          expandir: expandirSerie,
        },
      ),
    );
  expect(await lerNaAgenda(a, true)).toMatchObject([
    { ...detalhes, busy: false, connection_id: conexao },
  ]);
  const ocupado = await lerNaAgenda(a, false);
  expect(ocupado).toMatchObject([
    { busy: true, start_at: "2026-10-01T03:00:00.000Z", end_at: "2026-10-02T03:00:00.000Z" },
  ]);
  expect(JSON.stringify(ocupado)).not.toMatch(
    /convite-comum|Pessoa sintética|pessoa@exemplo|Sala sintética|reuniao\.exemplo|accepted/,
  );
  expect(await lerNaAgenda(b, true)).toEqual([]);
  const soOcupado = criarApi({
    ...bancada.ambiente.fontes,
    modulos: [contaNoServidor, bancada.conexoes.modulo],
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "mac",
        cliente: "sintetico",
        doAplicativo: true,
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  const url = new URL("http://localhost:3000/api/v1/consultas/eventosDoGoogle");
  url.searchParams.set("conexao", conexao);
  const bloqueada = await soOcupado.tratar(new Request(url));
  expect(bloqueada.status).toBe(403);
  expect(await bloqueada.text()).not.toMatch(
    /Pessoa sintética|pessoa@exemplo|Sala sintética|reuniao\.exemplo/,
  );
  const exportado = await bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
    bancada.conexoes.modulo.dadosDaConta.exportar({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
  expect(exportado).toMatchObject({ eventos_google: [detalhes] });
  expect(JSON.stringify(exportado)).not.toContain("não guardar");
  expect(JSON.stringify(bancada.registros)).not.toMatch(
    /Pessoa sintética|pessoa@exemplo|Sala sintética|reuniao\.exemplo/,
  );
  await bancada.ambiente.comoAdmin("UPDATE google_events SET meeting_url=$2 WHERE owner_id=$1", [
    a.titular,
    "https://pessoa:senha@reuniao.exemplo.invalid/sala",
  ]);
  expect(await lerEventos(a, conexao)).toMatchObject([{ meeting_url: null }]);
  expect(await lerNaAgenda(a, true)).toMatchObject([{ meeting_url: null }]);
  await bancada.ambiente.comoAdmin(
    "UPDATE connections SET status='needs_reconnect', reason='expired', needs_since=now() WHERE owner_id=$1 AND id=$2",
    [a.titular, conexao],
  );
  expect(await lerNaAgenda(a, true)).toEqual([]);
});
