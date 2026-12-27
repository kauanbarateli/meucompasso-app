import { diaCivil, fuso, somarDias } from "@app/base/tempo";
import { expect, it } from "vitest";
import { type Evento, ocorreEm, projetarSemana, type Quando } from "../dominio.ts";
import {
  destinoNoFuso,
  type EventoLido,
  editarComandoDeEvento,
  type JanelaAberta,
  lerEvento,
  ocorrenciaAindaExiste,
  rascunhoDaJanela,
} from "../lib/edicao.ts";

const zona = fuso("America/Sao_Paulo");
const base = {
  id: "compromisso",
  title: "Consulta",
  category: "work",
  schedule: {
    date: diaCivil("2027-03-17"),
    time: "10:00",
    time_zone: zona,
    duration_minutes: 60,
  },
  recurrence: null,
  exceptions: [],
} satisfies Evento;
const serie = {
  ...base,
  recurrence: { frequency: "weekly", weekdays: [3], until: diaCivil("2027-04-07") },
} satisfies Evento;

function editar(evento: Evento, data = "2027-03-17"): JanelaAberta & { modo: "editar" } {
  const [ocorrencia] = projetarSemana([evento], diaCivil(data), zona).occurrences;
  if (!ocorrencia) throw new Error("Falta a ocorrência do ensaio.");
  return {
    modo: "editar",
    ocorrencia: { ...ocorrencia, has_description: Boolean(ocorrencia.description) },
    acionador: {} as HTMLElement,
  };
}

it("usa o detalhe recém-lido como rascunho e mantém os horários que a pessoa não mudou", () => {
  const janela = editar(base);
  const evento: EventoLido = {
    version: 2,
    exceptions_version: 0,
    definition: {
      ...base,
      title: "Consulta remarcada",
      category: "personal",
      schedule: { ...base.schedule, date: diaCivil("2027-03-18"), time: "15:00" },
    },
  };
  const rascunho = rascunhoDaJanela(janela, evento);
  expect(rascunho).toMatchObject({
    title: "Consulta remarcada",
    category: "personal",
    date: "2027-03-18",
    time: "15:00",
  });
  const novo = lerEvento({ ...rascunho, title: "Novo título" }, zona);
  if (!novo.success) throw novo.error;
  expect(
    editarComandoDeEvento(evento, janela.ocorrencia, novo.data, "all", "editar").changes,
  ).toEqual({
    title: { seen: "Consulta remarcada", next: "Novo título" },
  });
});

it("na ocorrência com exceção, mostra o substituto mais recente e conserva a data original da chave", () => {
  const janela = editar(serie, "2027-03-24");
  const substituto = {
    ...serie,
    title: "Substituição",
    schedule: { ...serie.schedule, time: "16:00" },
  };
  const evento: EventoLido = {
    version: 2,
    exceptions_version: 2,
    definition: {
      ...serie,
      exceptions: [{ original_date: janela.ocorrencia.original_date, replacement: substituto }],
    },
  };
  const rascunho = rascunhoDaJanela(janela, evento);
  expect(rascunho).toMatchObject({ title: "Substituição", time: "16:00" });
  const novo = lerEvento({ ...rascunho, title: "Substituição revista" }, zona);
  if (!novo.success) throw novo.error;
  expect(
    editarComandoDeEvento(evento, janela.ocorrencia, novo.data, "one", "editar").changes,
  ).toHaveProperty(
    "exception_2027_03_24",
    expect.objectContaining({
      next: expect.objectContaining({
        replacement: expect.objectContaining({ title: "Substituição revista" }),
      }),
    }),
  );
});

it("ao levar a quarta para quinta em Todos, desloca a regra e conserva a primeira ocorrência", () => {
  const janela = editar(serie, "2027-03-24");
  const evento: EventoLido = { version: 1, exceptions_version: 0, definition: serie };
  const lido = lerEvento({ ...rascunhoDaJanela(janela, evento), date: "2027-03-25" }, zona);
  if (!lido.success) throw lido.error;
  const { changes } = editarComandoDeEvento(evento, janela.ocorrencia, lido.data, "all", "editar");
  expect(changes.quando?.next).toEqual({
    schedule: { ...serie.schedule, date: "2027-03-18" },
    recurrence: { frequency: "weekly", weekdays: [4], until: "2027-04-07" },
  });
});

it("o dia sugerido de um evento novo acompanha a data até a pessoa escolher dias", () => {
  const inicial = rascunhoDaJanela({
    modo: "nova",
    posicao: { dia: diaCivil("2027-03-20"), minuto: 480 },
    acionador: {} as HTMLElement,
  });
  const mudou = { ...inicial, title: "Aula", date: "2027-03-22", repeticao: "weekly" as const };
  expect(lerEvento(mudou, zona).data?.quando.recurrence).toMatchObject({ weekdays: [1] });
  expect(lerEvento({ ...mudou, dias: [3] }, zona).data?.quando.recurrence).toMatchObject({
    weekdays: [3],
  });
});

it("ao deixar de repetir, grava o dia da ocorrência que a pessoa abriu", () => {
  const janela = editar(serie, "2027-03-24");
  const evento: EventoLido = { version: 1, exceptions_version: 0, definition: serie };
  const lido = lerEvento({ ...rascunhoDaJanela(janela, evento), repeticao: "" }, zona);
  if (!lido.success) throw lido.error;
  const { changes } = editarComandoDeEvento(evento, janela.ocorrencia, lido.data, "all", "editar");
  expect(changes.quando?.next).toMatchObject({
    schedule: { date: "2027-03-24" },
    recurrence: null,
  });
});

it("ao mover um dia inteiro no teclado, conserva o dia civil entre São Paulo e Tóquio", () => {
  const dia = diaCivil("2027-03-18");
  expect(destinoNoFuso({ dia, minuto: 0 }, fuso("Asia/Tokyo"), zona, true)).toMatchObject({
    date: dia,
  });
});

it("mantém o dia mostrado ao passar o mensal de 28 de abril para 1º de maio", () => {
  const mensal = {
    ...base,
    schedule: { ...base.schedule, date: diaCivil("2027-03-28") },
    recurrence: { frequency: "monthly", until: diaCivil("2027-09-28") },
  } satisfies Evento;
  const janela = editar(mensal, "2027-04-28");
  const evento: EventoLido = { version: 1, exceptions_version: 0, definition: mensal };
  const novo = lerEvento({ ...rascunhoDaJanela(janela, evento), date: "2027-05-01" }, zona);
  if (!novo.success) throw novo.error;
  expect(
    editarComandoDeEvento(evento, janela.ocorrencia, novo.data, "all", "editar").changes.quando
      ?.next,
  ).toMatchObject({
    schedule: { date: "2027-04-01" },
    recurrence: { frequency: "monthly", until: "2027-09-28" },
  });
});

it("usa o dia 24 ao tornar mensal a ocorrência semanal que está à vista", () => {
  const janela = editar(serie, "2027-03-24");
  const evento: EventoLido = { version: 1, exceptions_version: 0, definition: serie };
  const novo = lerEvento({ ...rascunhoDaJanela(janela, evento), repeticao: "monthly" }, zona);
  if (!novo.success) throw novo.error;
  expect(
    editarComandoDeEvento(evento, janela.ocorrencia, novo.data, "all", "editar").changes.quando
      ?.next,
  ).toMatchObject({
    schedule: { date: "2027-03-24" },
    recurrence: { frequency: "monthly", until: "2027-04-07" },
  });
});

it("em todos os dias de um ano, a série contém o dia visto e começa na primeira ocorrência válida", () => {
  const inicio = diaCivil("2026-12-28");
  const fim = diaCivil("2028-01-31");
  const exemplos = [
    { frequency: "daily", until: fim },
    { frequency: "weekly", weekdays: [1, 3], until: fim },
    { frequency: "monthly", until: fim },
  ] satisfies NonNullable<EventoLido["definition"]["recurrence"]>[];
  for (const recurrence of exemplos) {
    const definicao = {
      ...base,
      schedule: { ...base.schedule, date: inicio },
      recurrence,
    } satisfies Evento;
    const janela = editar(definicao, "2027-05-28");
    const evento: EventoLido = { version: 1, exceptions_version: 0, definition: definicao };
    const rascunho = rascunhoDaJanela(janela, evento);
    for (let i = 0; i < 365; i++) {
      const date = somarDias(diaCivil("2027-01-01"), i);
      for (const repeticao of ["daily", "weekly", "monthly"] as const) {
        const novo = lerEvento({ ...rascunho, date, repeticao }, zona);
        if (!novo.success) throw novo.error;
        const { changes } = editarComandoDeEvento(
          evento,
          janela.ocorrencia,
          novo.data,
          "all",
          "editar",
        );
        const quando = (changes.quando?.next as Quando | undefined) ?? definicao;
        const etiqueta = `${recurrence.frequency} para ${repeticao} em ${date}`;
        expect(quando.schedule.date >= inicio, etiqueta).toBe(true);
        expect(ocorreEm(quando, date), etiqueta).toBe(true);
        expect(ocorreEm(quando, quando.schedule.date), etiqueta).toBe(true);
        expect(ocorreEm(quando, somarDias(quando.schedule.date, -1)), etiqueta).toBe(false);
        expect(quando.recurrence?.until, etiqueta).toBe(fim);
      }
    }
  }
});

it("não desloca a série ao editar só o título de uma ocorrência excepcional", () => {
  const mensal = {
    ...base,
    schedule: { ...base.schedule, date: diaCivil("2027-03-28") },
    recurrence: { frequency: "monthly" as const, until: null },
    exceptions: [
      {
        original_date: diaCivil("2027-04-28"),
        replacement: {
          title: "Consulta",
          category: "work" as const,
          schedule: { ...base.schedule, date: diaCivil("2027-04-30") },
        },
      },
    ],
  } satisfies Evento;
  const janela = editar(mensal, "2027-04-30");
  const evento: EventoLido = { version: 1, exceptions_version: 1, definition: mensal };
  const novo = lerEvento({ ...rascunhoDaJanela(janela, evento), title: "Novo título" }, zona);
  if (!novo.success) throw novo.error;
  const changes = editarComandoDeEvento(
    evento,
    janela.ocorrencia,
    novo.data,
    "all",
    "editar",
  ).changes;
  expect(changes).not.toHaveProperty("quando");
  expect(changes).toHaveProperty("ocorrencia_vista");
});

it("reconhece ocorrência cancelada ao reler depois de conflito", () => {
  const janela = editar(serie, "2027-03-24");
  const definition = {
    ...serie,
    exceptions: [{ original_date: janela.ocorrencia.original_date, replacement: null }],
  } satisfies Evento;
  expect(ocorrenciaAindaExiste(definition, janela.ocorrencia)).toBe(false);
  expect(ocorrenciaAindaExiste(serie, janela.ocorrencia)).toBe(true);
});
