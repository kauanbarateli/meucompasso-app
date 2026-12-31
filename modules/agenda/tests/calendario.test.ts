import { diaCivil, fuso, instante } from "@app/base/tempo";
import { expect, it } from "vitest";
import {
  diasDoMes,
  feriadoNacional,
  mudarMes,
  resumoDaAgenda,
  semOcupados,
} from "../lib/calendario.ts";

it("o mês fecha as semanas de segunda a domingo, inclusive na virada do ano", () => {
  const dias = diasDoMes(diaCivil("2026-01-17"));
  expect(dias[0]).toBe("2025-12-29");
  expect(dias.at(-1)).toBe("2026-02-01");
  expect(diasDoMes(diaCivil("2026-03-14"))).toHaveLength(42);
  expect(diasDoMes(diaCivil("2021-02-15"))).toHaveLength(28);
});
it("ao mudar de mês, limita o dia ao último válido e conserva o ano correto", () => {
  expect(mudarMes(diaCivil("2024-03-31"), -1)).toBe("2024-02-29");
  expect(mudarMes(diaCivil("2026-01-31"), 1)).toBe("2026-02-28");
  expect(mudarMes(diaCivil("2026-12-31"), 1)).toBe("2027-01-31");
});
it("marca os feriados nacionais sem misturar pontos facultativos", () => {
  for (const data of ["2024-03-29", "2025-04-18", "2026-04-03", "2027-03-26", "2038-04-23"]) {
    expect(feriadoNacional(diaCivil(data))).toBe("Paixão de Cristo");
  }
  for (const data of [
    "01-01",
    "04-21",
    "05-01",
    "09-07",
    "10-12",
    "11-02",
    "11-15",
    "11-20",
    "12-25",
  ])
    expect(feriadoNacional(diaCivil(`2026-${data}`))).toBeTruthy();
  for (const data of ["2023-11-20", "2026-02-17", "2026-04-05", "2026-06-04"])
    expect(feriadoNacional(diaCivil(data))).toBeUndefined();
});

const virada = {
  starts_on: diaCivil("2026-12-28"),
  ends_before: diaCivil("2027-01-04"),
  time_zone: fuso("America/Sao_Paulo"),
  occurrences: [],
  limited: false,
};

it("uma semana entre dois anos diferencia dias lidos de dias ainda sem dados", () => {
  const parcial = resumoDaAgenda(virada, instante("2027-01-05T13:00:00Z"));
  expect(parcial.quantidade(diaCivil("2026-12-27"))).toBeUndefined();
  expect(parcial.quantidade(diaCivil("2026-12-28"))).toBe(0);
  expect(parcial.quantidade(diaCivil("2027-01-03"))).toBe(0);
  expect(parcial.quantidade(diaCivil("2027-01-04"))).toBeUndefined();
  expect(parcial.proximos).toBeUndefined();
  const domingo = resumoDaAgenda(virada, instante("2027-01-04T01:00:00Z"));
  expect(domingo.hoje).toBe("2027-01-03");
  expect(domingo.proximos).toEqual([]);
});

it("o calendário e Hoje aceitam os períodos complementares sem reutilizar um dia desatualizado", () => {
  const agora = instante("2027-01-05T13:00:00Z");
  const data = diaCivil("2027-01-05");
  const evento = {
    event_id: "exemplo",
    original_date: data,
    category: "study",
    title: "Desenho",
    schedule: { date: data, time_zone: virada.time_zone, time: "11:00", duration_minutes: 60 },
    starts_at: instante("2027-01-05T14:00:00Z"),
    ends_at: instante("2027-01-05T15:00:00Z"),
    has_description: false,
  } as const;
  const hoje = {
    ...virada,
    starts_on: data,
    ends_before: diaCivil("2027-01-06"),
    occurrences: [evento],
  };
  const mes = { ...hoje, starts_on: diaCivil("2027-01-01"), ends_before: diaCivil("2027-02-01") };
  const completo = resumoDaAgenda(virada, agora, { mes, hoje });
  expect(completo.quantidade(data)).toBe(1);
  expect(completo.trechos(data)?.map(({ ocorrencia }) => ocorrencia.title)).toEqual(["Desenho"]);
  expect(completo.trechos(diaCivil("2027-01-06"))).toEqual([]);
  expect(completo.trechos(diaCivil("2027-02-01"))).toBeUndefined();
  expect(completo.proximos?.map(({ ocorrencia }) => ocorrencia.title)).toEqual(["Desenho"]);
  expect(
    resumoDaAgenda(virada, instante("2027-01-06T12:00:00Z"), { hoje }).proximos,
  ).toBeUndefined();
  const outroFuso = { ...hoje, time_zone: fuso("Asia/Tokyo") };
  expect(resumoDaAgenda(virada, agora, { hoje: outroFuso }).proximos).toBeUndefined();
  expect(resumoDaAgenda(virada, agora, { mes: outroFuso }).trechos(data)).toBeUndefined();
});

it("o mês omite horários restritos sem alterar a semana nem completar datas ausentes", () => {
  const data = diaCivil("2026-12-28");
  const aula = {
    event_id: "aula",
    original_date: data,
    category: "work",
    title: "Aula",
    schedule: { date: data, time_zone: virada.time_zone, time: "11:00", duration_minutes: 60 },
    starts_at: instante("2026-12-28T14:00:00Z"),
    ends_at: instante("2026-12-28T15:00:00Z"),
    has_description: false,
  } as const;
  const ocupado = { ...aula, busy: true, event_id: "ocupado-0", title: "Ocupado" } as const;
  const semana = { ...virada, occurrences: [ocupado, aula] };
  const visivel = semOcupados(semana);
  const outra = {
    ...virada,
    starts_on: diaCivil("2027-01-04"),
    ends_before: diaCivil("2027-01-11"),
  };
  const resumo = resumoDaAgenda(outra, instante("2026-12-28T13:00:00Z"), {
    mes: visivel,
    hoje: visivel,
  });
  expect(semana.occurrences).toHaveLength(2);
  expect(resumo.quantidade(data)).toBe(1);
  expect(resumo.proximos?.map(({ ocorrencia }) => ocorrencia.title)).toEqual(["Aula"]);
  expect(resumo.quantidade(diaCivil("2026-12-27"))).toBeUndefined();
});
