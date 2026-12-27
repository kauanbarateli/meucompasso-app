import { diaCivil, fuso } from "@app/base/tempo";
import { expect, it } from "vitest";
import { type Evento, projetarSemana } from "../dominio.ts";
import {
  destinoNoFuso,
  type EventoLido,
  editarComandoDeEvento,
  type JanelaAberta,
  lerEvento,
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
    recurrence: { frequency: "weekly", weekdays: [4], until: "2027-04-08" },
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
  const horario = {
    date: diaCivil("2027-03-17"),
    time: null,
    duration_minutes: null,
    time_zone: zona,
  };
  expect(destinoNoFuso({ dia, minuto: 0 }, fuso("Asia/Tokyo"), horario)).toMatchObject({
    date: dia,
  });
});
