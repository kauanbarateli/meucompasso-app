import { diaCivil, fuso } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  aplicarMudanca,
  distribuirHorarios,
  type Evento,
  ocorrenciasNoDia,
  projetarSemana,
} from "../dominio.ts";

const zona = fuso("America/New_York");
const dia = diaCivil;

const evento = {
  id: "evento",
  title: "Encontro",
  category: "work",
  schedule: { date: dia("2027-03-07"), time: "09:00", time_zone: zona, duration_minutes: 60 },
  recurrence: { frequency: "weekly", weekdays: [0, 3], until: null },
  exceptions: [],
} satisfies Evento;

describe("semana da Agenda", () => {
  it("mantém a quarta ao mover apenas o domingo e calcula o horário no fuso da série", () => {
    const serie: Evento = {
      ...evento,
      exceptions: [
        {
          original_date: dia("2027-03-14"),
          replacement: {
            title: evento.title,
            category: evento.category,
            schedule: { ...evento.schedule, date: dia("2027-03-15"), time: "12:00" },
          },
        },
      ],
    };
    const anterior = projetarSemana([serie], dia("2027-03-14"), zona);
    expect(anterior.occurrences.map((oc) => oc.starts_at)).toEqual(["2027-03-10T14:00:00.000Z"]);
    const seguinte = projetarSemana([serie], dia("2027-03-16"), zona);
    expect(seguinte.occurrences.map((oc) => [oc.original_date, oc.starts_at])).toEqual([
      ["2027-03-14", "2027-03-15T16:00:00.000Z"],
      ["2027-03-17", "2027-03-17T13:00:00.000Z"],
      ["2027-03-21", "2027-03-21T13:00:00.000Z"],
    ]);
  });
});

it("avança pelo salto, usa a primeira hora repetida e retoma a hora de parede da série", () => {
  const serie: Evento = {
    ...evento,
    schedule: { ...evento.schedule, time: "02:30" },
    recurrence: { frequency: "weekly", weekdays: [0], until: null },
  };
  expect(projetarSemana([serie], dia("2027-03-14"), zona).occurrences[0]?.starts_at).toBe(
    "2027-03-14T07:30:00.000Z",
  );
  expect(projetarSemana([serie], dia("2027-03-21"), zona).occurrences[0]?.starts_at).toBe(
    "2027-03-21T06:30:00.000Z",
  );
  const repetida = { ...serie, schedule: { ...evento.schedule, time: "01:30" } };
  expect(projetarSemana([repetida], dia("2027-11-07"), zona).occurrences[0]?.starts_at).toBe(
    "2027-11-07T05:30:00.000Z",
  );
});

it("pula o mês sem dia 31 e inclui o último dia de repetição", () => {
  const serie: Evento = {
    ...evento,
    schedule: { ...evento.schedule, date: dia("2027-01-31") },
    recurrence: { frequency: "monthly", until: dia("2027-03-31") },
  };
  expect(projetarSemana([serie], dia("2027-02-28"), zona).occurrences).toEqual([]);
  expect(projetarSemana([serie], dia("2027-03-31"), zona).occurrences).toMatchObject([
    { original_date: "2027-03-31" },
  ]);
  expect(projetarSemana([serie], dia("2027-05-31"), zona).occurrences).toEqual([]);
});

it("expande só a semana pedida mesmo para uma série diária antiga", () => {
  const serie: Evento = {
    ...evento,
    schedule: { ...evento.schedule, date: dia("2000-01-01") },
    recurrence: { frequency: "daily", until: dia("2027-03-17") },
  };
  expect(
    projetarSemana([serie], dia("2027-03-16"), zona).occurrences.map((oc) => oc.original_date),
  ).toEqual(["2027-03-15", "2027-03-16", "2027-03-17"]);
});

it("mantém o dia inteiro no calendário e recorta à meia-noite os horários que viram o dia", () => {
  const inteiro: Evento = {
    ...evento,
    recurrence: null,
    schedule: { date: dia("2027-03-14"), time: null, duration_minutes: null, time_zone: zona },
  };
  const noturno: Evento = {
    ...evento,
    id: "noturno",
    recurrence: null,
    schedule: { ...evento.schedule, date: dia("2027-03-14"), time: "23:30", duration_minutes: 60 },
  };
  const domingo = projetarSemana([inteiro, noturno], dia("2027-03-14"), zona);
  const segunda = projetarSemana([inteiro, noturno], dia("2027-03-15"), zona);
  expect(domingo.occurrences).toMatchObject([
    { starts_at: "2027-03-14T05:00:00.000Z", ends_at: "2027-03-15T04:00:00.000Z" },
    { event_id: "noturno", starts_at: "2027-03-15T03:30:00.000Z" },
  ]);
  expect(segunda.occurrences).toMatchObject([{ event_id: "noturno" }]);
  expect(ocorrenciasNoDia(segunda.occurrences, dia("2027-03-15"), zona)).toMatchObject([
    { inicio: "2027-03-15T04:00:00.000Z", fim: "2027-03-15T04:30:00.000Z" },
  ]);
});

it("usa colunas iguais até três, marca a quarta e libera o horário no instante do fim", () => {
  const noDia = dia("2027-03-17");
  const eventos = [
    { id: "a", time: "09:00" },
    { id: "b", time: "09:00" },
    { id: "c", time: "09:00" },
    { id: "d", time: "09:00" },
    { id: "seguinte", time: "10:00" },
  ].map(({ id, time }) => ({
    ...evento,
    id,
    recurrence: null,
    schedule: { ...evento.schedule, time, date: noDia },
  }));
  const { occurrences } = projetarSemana(eventos, noDia, zona);
  const faixas = distribuirHorarios(ocorrenciasNoDia(occurrences, noDia, zona));
  expect(
    faixas.map(({ ocorrencia, coluna, colunas }) => [ocorrencia.event_id, coluna, colunas]),
  ).toEqual([
    ["a", 0, 3],
    ["b", 1, 3],
    ["c", 2, 3],
    ["d", null, 3],
    ["seguinte", 0, 1],
  ]);
});

it("limita a resposta a 500 ocorrências e avisa que há mais", () => {
  const eventos = Array.from({ length: 501 }, (_, index) => ({
    ...evento,
    id: String(index),
    recurrence: null,
  }));
  const semana = projetarSemana(eventos, evento.schedule.date, zona);
  expect(semana.occurrences).toHaveLength(500);
  expect(semana.limited).toBe(true);
});

it.each([
  { action: "edit", replacement: { ...evento, title: "Série editada" } },
  { action: "move", schedule: { ...evento.schedule, time: "11:00" } },
  { action: "delete" },
] as const)(
  "retira tanto a exceção movida quanto a cancelada ao aplicar $action a Todos",
  (acao) => {
    const movido = aplicarMudanca(evento, {
      scope: "one",
      exception: {
        original_date: dia("2027-03-14"),
        replacement: { ...evento, schedule: { ...evento.schedule, date: dia("2027-03-15") } },
      },
    });
    if (!movido.event) throw new Error("Evento ausente.");
    const cancelado = aplicarMudanca(movido.event, {
      scope: "one",
      exception: { original_date: dia("2027-03-10"), replacement: null },
    });
    if (!cancelado.event) throw new Error("Evento ausente.");
    const resultado = aplicarMudanca(cancelado.event, { scope: "all", ...acao });
    expect(resultado.exceptions_removed).toBe(2);
    if (acao.action === "delete") {
      expect(resultado.event).toBeNull();
      return;
    }
    expect(resultado.event?.exceptions).toEqual([]);
    if (acao.action === "edit") expect(resultado.event?.title).toBe("Série editada");
    else expect(resultado.event?.schedule.time).toBe("11:00");
  },
);

it("desloca os dias escolhidos e o término quando move o início da série para outro dia", () => {
  const serie = {
    ...evento,
    recurrence: { frequency: "weekly", weekdays: [0, 3], until: dia("2027-03-17") },
  } satisfies Evento;
  const resultado = aplicarMudanca(serie, {
    scope: "all",
    action: "move",
    schedule: { ...serie.schedule, date: dia("2027-03-08") },
  });
  expect(resultado.event?.recurrence).toEqual({
    frequency: "weekly",
    weekdays: [1, 4],
    until: "2027-03-18",
  });
});

it("mantém as primeiras 500 ocorrências pelo horário, mesmo percorrendo horários mais tarde primeiro", () => {
  const date = diaCivil("2027-03-17");
  const base = { ...evento, recurrence: null, schedule: { ...evento.schedule, date } };
  const tarde = Array.from({ length: 501 }, (_, i) => ({
    ...base,
    id: `tarde-${i}`,
    schedule: { ...base.schedule, time: "18:00" },
  }));
  const cedo = { ...base, id: "ultimo-id", schedule: { ...base.schedule, time: "08:00" } };
  const semana = projetarSemana([...tarde, cedo], date, fuso("America/Sao_Paulo"));
  expect(semana.limited).toBe(true);
  expect(semana.occurrences).toHaveLength(500);
  expect(semana.occurrences[0]?.event_id).toBe("ultimo-id");
});
