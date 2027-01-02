import { diaCivil, instante, somarDias } from "@app/base/tempo";
import { expect, it } from "vitest";
import { respostaMesDaAgenda } from "../contrato.ts";
import { diasDoMes, mudarMes, resumoDaAgenda } from "../lib/calendario.ts";
import { type MesGuardado, periodosDaTela } from "../lib/mes.ts";
import { gradeDoMes } from "../lib/montagem.ts";

const ocupado = {
  busy: true,
  starts_at: "2026-03-16T17:00:00.000Z",
  ends_at: "2026-03-16T17:30:00.000Z",
};
const periodo = (starts_on: string, ends_before: string, occurrences: unknown[] = [ocupado]) => ({
  starts_on,
  ends_before,
  time_zone: "America/New_York",
  occurrences,
  limited: false,
});
const dados = respostaMesDaAgenda.parse({
  today: "2026-03-16",
  time_zone: "America/New_York",
  mes: periodo("2026-02-23", "2026-04-06"),
  hoje: periodo("2026-03-16", "2026-03-17"),
});
const pedido = { conta: "conta-sintetica", mes: "2026-03", versao: 2 };
const guardado: MesGuardado = { ...pedido, dados };

it("sem leitura, de outra conta ou de outro filtro, não há período nenhum", () => {
  expect(periodosDaTela(undefined, pedido, null)).toEqual({});
  expect(periodosDaTela(guardado, { ...pedido, conta: "outra" }, null)).toEqual({});
  expect(periodosDaTela(guardado, { ...pedido, versao: 3 }, null)).toEqual({});
});

it("ao mudar de mês, o mês anterior não responde pelo novo, e hoje continua", () => {
  const lido = periodosDaTela(guardado, { ...pedido, mes: "2026-04" }, null);
  expect(lido.mes).toBeUndefined();
  expect(lido.hoje?.starts_on).toBe("2026-03-16");
});

it("completa o horário ocupado como a semana faz", () => {
  expect(periodosDaTela(guardado, pedido, null).mes?.occurrences).toMatchObject([
    { title: "Ocupado", schedule: { date: "2026-03-16", time: "13:00", duration_minutes: 30 } },
  ]);
});

it("a escolha ainda não salva esconde no mês o mesmo que esconde na semana", () => {
  const lido = periodosDaTela(guardado, pedido, { own_visible: true, hidden_connections: [] });
  expect(lido.mes?.occurrences).toEqual([]);
  expect(lido.hoje?.occurrences).toEqual([]);
});

it("o resumo conta o dia de outra semana pelo mês e não inventa o que ficou fora dele", () => {
  const semana = {
    starts_on: diaCivil("2026-04-06"),
    ends_before: diaCivil("2026-04-13"),
    time_zone: dados.time_zone,
    occurrences: [],
    limited: false,
  };
  const resumo = resumoDaAgenda(
    semana,
    instante("2026-03-16T14:00:00.000Z"),
    periodosDaTela(guardado, pedido, null),
  );
  expect(resumo.quantidade(diaCivil("2026-03-16"))).toBe(1);
  expect(resumo.quantidade(diaCivil("2026-03-02"))).toBe(0);
  expect(resumo.quantidade(diaCivil("2026-02-22"))).toBeUndefined();
  expect(resumo.proximos).toHaveLength(1);
});

it("o serviço pede as mesmas semanas que a tela desenha", () => {
  let mes = diaCivil("2025-01-15");
  for (let i = 0; i < 48; i++) {
    const dias = diasDoMes(mes);
    expect(gradeDoMes(mes)).toEqual({
      starts_on: dias[0],
      ends_before: somarDias(dias.at(-1) ?? mes, 1),
    });
    mes = mudarMes(mes, 1);
  }
});
