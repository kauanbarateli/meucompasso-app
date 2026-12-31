/** O mês da Agenda e o dia de hoje, por uma consulta só. Só dados sintéticos. */
import { respostaMesDaAgenda } from "@app/agenda/contrato";
import { fuso } from "@app/base/tempo";
import type { Consulta } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { camposParaCriarEvento, definicaoAgendaSintetica as definicao } from "./fixtures/agenda.ts";

let ambiente: Ambiente;
let a: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa({ fuso: "America/New_York" });
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => ambiente?.fechar());

async function mes(date?: string, pessoa = a) {
  const resposta = await pessoa.consulta("mesDaAgenda", date ? { date } : {});
  expect(resposta.status).toBe(200);
  return respostaMesDaAgenda.parse(resposta.corpo.data);
}

const titulos = (ocorrencias: readonly object[]) =>
  ocorrencias.map((item) => ("title" in item ? item.title : "Ocupado"));

interface Pedido {
  date: string;
  time?: string | null;
  duration_minutes?: number | null;
  time_zone?: string;
  recurrence?: unknown;
}

async function criar(
  title: string,
  {
    date,
    time = "10:00",
    duration_minutes = 60,
    time_zone = "America/New_York",
    recurrence = null,
  }: Pedido,
  pessoa = a,
) {
  const resposta = await pessoa.comando("criarEvento", {
    entity_id: ambiente.novoId(),
    changes: camposParaCriarEvento({
      title,
      category: "work",
      schedule: {
        date,
        time,
        time_zone,
        duration_minutes: time === null ? null : duration_minutes,
      },
      recurrence,
    }),
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
}

async function reservar(date: string, pessoa = a) {
  const tarefa = ambiente.novoId();
  const criada = await pessoa.comando("criarTarefa", {
    entity_id: tarefa,
    changes: {
      title: { next: "Tarefa sintética" },
      description: { next: "" },
      due_on: { next: date },
      due_time: { next: "18:00" },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  const reserva = await pessoa.comando("criarReserva", {
    entity_id: ambiente.novoId(),
    changes: {
      task_id: { next: tarefa },
      quando: {
        next: { date, time: "13:00", time_zone: "America/New_York", duration_minutes: 30 },
      },
    },
  });
  expect(reserva.corpo.receipt.result).toBe("applied");
}

async function contaGoogle(pessoa = a) {
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
     VALUES ($1,$2,'google',$3,'Conta sintética',now(),now(),'web')`,
    [pessoa.titular, conexao, `origem-${conexao}`],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true)",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [pessoa.titular, calendario, conexao],
  );
  return {
    conexao,
    async diaInteiro(titulo: string, de: string, antesDe: string) {
      await ambiente.comoAdmin(
        `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_day,end_day,changed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())`,
        [pessoa.titular, ambiente.novoId(), calendario, ambiente.novoId(), titulo, de, antesDe],
      );
    },
    async comHora(titulo: string, inicio: string, fim: string, regras: string[] = []) {
      await ambiente.comoAdmin(
        `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,recurrence,changed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'America/New_York','America/New_York',$8,now())`,
        [
          pessoa.titular,
          ambiente.novoId(),
          calendario,
          ambiente.novoId(),
          titulo,
          inicio,
          fim,
          regras,
        ],
      );
    },
  };
}

/** Quem só pode ler a agenda: sem detalhes do Google e sem títulos de Tarefas. */
async function mesSemDetalhes(date: string) {
  const consultas: Readonly<Record<string, Consulta>> =
    MODULOS.find(({ id }) => id === "agenda")?.consultas ?? {};
  const consulta = consultas.mesDaAgenda;
  if (!consulta) throw new Error("Consulta ausente.");
  const entrada = { date } as never;
  const lida = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    consulta.carregar(
      {
        banco,
        titular: a.titular,
        fuso: fuso("America/New_York"),
        agora: ambiente.relogio.agora(),
        temCapacidade: (nome: string) => nome === "agenda.ler",
      } as never,
      entrada,
    ),
  );
  return respostaMesDaAgenda.parse(consulta.montar(lida as never, entrada));
}

it("entrega as semanas inteiras do mês e o dia de hoje no mesmo pedido", async () => {
  // O relógio do ambiente está em 16/03/2026, um ano antes do mês pedido.
  await criar("Só hoje", { date: "2026-03-16" });
  const id = ambiente.novoId();
  const serie = await a.comando("criarEvento", {
    entity_id: id,
    changes: camposParaCriarEvento(definicao),
  });
  expect(serie.corpo.receipt.result).toBe("applied");
  const quandoVisto = { schedule: definicao.schedule, recurrence: definicao.recurrence };
  const movida = await a.comando("editarOcorrencia", {
    entity_id: id,
    observed_version: 1,
    changes: {
      quando: { seen: quandoVisto, next: quandoVisto },
      exception_2027_03_14: {
        seen: null,
        next: {
          replacement: {
            title: "Compromisso movido",
            category: "personal",
            schedule: { ...definicao.schedule, date: "2027-03-15", time: "12:00" },
          },
        },
      },
    },
  });
  expect(movida.corpo.receipt.result).toBe("applied");

  const lido = await mes("2027-03-16");

  expect(lido).toMatchObject({
    today: "2026-03-16",
    time_zone: "America/New_York",
    mes: {
      starts_on: "2027-03-01",
      ends_before: "2027-04-05",
      time_zone: "America/New_York",
      limited: false,
    },
    hoje: {
      starts_on: "2026-03-16",
      ends_before: "2026-03-17",
      time_zone: "America/New_York",
      limited: false,
    },
  });
  expect(titulos(lido.hoje.occurrences)).toEqual(["Só hoje"]);
  expect(
    lido.mes?.occurrences.map((item) => ("original_date" in item ? item.original_date : "")),
  ).toEqual([
    "2027-03-07",
    "2027-03-10",
    "2027-03-14",
    "2027-03-17",
    "2027-03-21",
    "2027-03-24",
    "2027-03-28",
    "2027-03-31",
    "2027-04-04",
  ]);
  // O dia movido muda de horário, e o horário de verão já começou.
  expect(lido.mes?.occurrences[2]).toMatchObject({
    title: "Compromisso movido",
    starts_at: "2027-03-15T16:00:00.000Z",
  });

  const semData = await mes();
  expect(semData.mes).toMatchObject({ starts_on: "2026-02-23", ends_before: "2026-04-06" });
});

it("vira o mês e o ano sem perder o que atravessa a meia-noite", async () => {
  await criar("Antes da grade", { date: "2026-11-29" });
  await criar("Cruza a entrada", { date: "2026-11-29", time: "23:30" });
  await criar("Cruza o ano", { date: "2026-12-31", time: "23:00", duration_minutes: 120 });
  await criar("Diário", {
    date: "2026-12-30",
    time: "08:00",
    recurrence: { frequency: "daily", until: "2027-01-02" },
  });
  await criar("Último dia", { date: "2027-01-03", time: null });
  await criar("Depois da grade", { date: "2027-01-04", time: null });

  const lido = await mes("2026-12-15");

  expect(lido.mes).toMatchObject({ starts_on: "2026-11-30", ends_before: "2027-01-04" });
  expect(titulos(lido.mes?.occurrences ?? [])).toEqual([
    "Cruza a entrada",
    "Diário",
    "Diário",
    "Cruza o ano",
    "Diário",
    "Diário",
    "Último dia",
  ]);
});

it("corta a grade pela meia-noite do fuso da conta, não pelo do compromisso", async () => {
  // 00:30 em São Paulo ainda é 23:30 de domingo em Nova York; 01:30 já é segunda.
  await criar("Dentro", { date: "2027-04-05", time: "00:30", time_zone: "America/Sao_Paulo" });
  await criar("Fora", { date: "2027-04-05", time: "01:30", time_zone: "America/Sao_Paulo" });

  const lido = await mes("2027-03-01");

  expect(titulos(lido.mes?.occurrences ?? [])).toEqual(["Dentro"]);
});

it("inclui o evento de vários dias e a série do Google que passam pela grade", async () => {
  const google = await contaGoogle();
  await google.diaInteiro("Viagem", "2027-02-27", "2027-03-03");
  await google.comHora("Semanal", "2027-02-18T15:00:00Z", "2027-02-18T16:00:00Z", [
    "RRULE:FREQ=WEEKLY;COUNT=4",
  ]);

  const lido = await mes("2027-03-10");

  expect(lido.mes?.occurrences).toMatchObject([
    { title: "Viagem", schedule: { date: "2027-02-27", time: null } },
    { title: "Semanal", starts_at: "2027-03-04T15:00:00.000Z" },
    { title: "Semanal", starts_at: "2027-03-11T15:00:00.000Z" },
  ]);
});

it("não mostra a uma conta o compromisso de outra", async () => {
  const b = await ambiente.pessoa({ fuso: "America/New_York" });
  await criar("Só de A", { date: "2026-03-16" });
  await reservar("2026-03-17");
  await (await contaGoogle()).comHora(
    "Google de A",
    "2026-03-16T18:00:00Z",
    "2026-03-16T19:00:00Z",
  );
  await criar("Só de B", { date: "2026-03-16" }, b);

  const deB = await mes("2026-03-16", b);
  const deA = await mes("2026-03-16");

  expect(titulos(deB.mes?.occurrences ?? [])).toEqual(["Só de B"]);
  expect(titulos(deB.hoje.occurrences)).toEqual(["Só de B"]);
  expect(titulos(deA.mes?.occurrences ?? [])).toEqual([
    "Só de A",
    "Google de A",
    "Tarefa sintética",
  ]);
});

it("sem permissão de detalhes entrega só horários ocupados, inclusive hoje", async () => {
  await reservar("2026-03-16");
  await (await contaGoogle()).comHora("Segredo", "2026-03-16T18:00:00Z", "2026-03-16T19:00:00Z");

  const lido = await mesSemDetalhes("2027-05-10");

  expect(lido.mes?.occurrences).toEqual([]);
  expect(lido.hoje.occurrences).toEqual([
    { busy: true, starts_at: "2026-03-16T17:00:00.000Z", ends_at: "2026-03-16T17:30:00.000Z" },
    { busy: true, starts_at: "2026-03-16T18:00:00.000Z", ends_at: "2026-03-16T19:00:00.000Z" },
  ]);
});

it("aplica o filtro escolhido ao mês e ao dia de hoje", async () => {
  await criar("Meu", { date: "2026-03-16" });
  const google = await contaGoogle();
  await google.comHora("Da conta oculta", "2026-03-16T18:00:00Z", "2026-03-16T19:00:00Z");
  await (await contaGoogle()).comHora("Visível", "2026-03-16T20:00:00Z", "2026-03-16T21:00:00Z");
  await ambiente.comoAdmin(
    `INSERT INTO agenda_google_preferences (owner_id,version,own_visible,hidden_connections,categories,changed_at,changed_channel)
     VALUES ($1,2,false,$2,'{}',now(),'web')`,
    [a.titular, [google.conexao]],
  );

  const lido = await mes("2026-03-16");

  expect(titulos(lido.mes?.occurrences ?? [])).toEqual(["Visível"]);
  expect(titulos(lido.hoje.occurrences)).toEqual(["Visível"]);
});

it("no limite, o mês deixa de cobrir os dias a partir do primeiro que ficou de fora", async () => {
  // 16 séries diárias em 35 dias são 560 ocorrências; a 501ª cai em 01/04.
  for (let n = 0; n < 16; n++) {
    await criar(`Série ${n}`, {
      date: "2027-03-01",
      recurrence: { frequency: "daily", until: null },
    });
  }

  const lido = await mes("2027-03-16");

  expect(lido.mes).toMatchObject({
    starts_on: "2027-03-01",
    ends_before: "2027-04-01",
    limited: true,
  });
  // Só ficam os dias inteiros: 31 deles, com 16 ocorrências cada.
  expect(lido.mes?.occurrences).toHaveLength(496);
});

it("lê o mês cheio e o vazio com um número fixo de consultas", async () => {
  const vazia = await ambiente.pessoa({ fuso: "America/New_York" });
  const um = await ambiente.pessoa({ fuso: "America/New_York" });
  await criar("Um", { date: "2026-03-16" }, um);
  await reservar("2026-03-17", um);
  await (await contaGoogle(um)).comHora("Um", "2026-03-18T18:00:00Z", "2026-03-18T19:00:00Z");
  for (let dia = 2; dia <= 21; dia++) {
    await reservar(`2026-03-${String(dia).padStart(2, "0")}`);
  }
  await criar("Diário", { date: "2026-03-01", recurrence: { frequency: "daily", until: null } });
  const google = await contaGoogle();
  await google.comHora("Semanal", "2026-03-02T18:00:00Z", "2026-03-02T19:00:00Z", [
    "RRULE:FREQ=WEEKLY",
  ]);
  await (await contaGoogle()).diaInteiro("Viagem", "2026-03-10", "2026-03-14");

  const idas = vi.spyOn(pg.Client.prototype, "query");
  async function contar(pessoa: Pessoa) {
    idas.mockClear();
    const lido = await mes("2026-03-16", pessoa);
    const textos = idas.mock.calls.map(([pedido]) =>
      typeof pedido === "string" ? pedido : ((pedido as { text?: string }).text ?? ""),
    );
    return {
      total: textos.length,
      agenda: textos.filter((texto) =>
        /from "?(agenda_events|tasks|google_events|agenda_google_preferences)\b/i.test(texto),
      ).length,
      ocorrencias: lido.mes?.occurrences.length,
    };
  }

  const semNada = await contar(vazia);
  const comUm = await contar(um);
  const cheio = await contar(a);
  console.info("consultas do mês", { semNada, comUm, cheio });

  expect(semNada).toMatchObject({ agenda: 3, ocorrencias: 0 });
  expect(comUm).toMatchObject({ agenda: 4, total: semNada.total + 1 });
  expect(cheio).toMatchObject({ agenda: 4, total: comUm.total });
  expect(cheio.ocorrencias).toBeGreaterThan(50);
});
