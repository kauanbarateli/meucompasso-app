/** A regra que põe o que falta estudar nos horários livres. Só dados sintéticos. */
import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  distribuir,
  FAIXA_PADRAO,
  minutosQueResolvem,
  type PedidoDePlano,
  type Sessao,
} from "../lib/distribuicao.ts";

const d = diaCivil;
const aulas = (quantas: number, minutos = 30) =>
  Array.from({ length: quantas }, (_, i) => ({ id: `aula-${i + 1}`, minutos }));
/** De segunda, 16 de março, com a prova no sábado 21. */
const pedido = (mudancas: Partial<PedidoDePlano> = {}): PedidoDePlano => ({
  aulas: aulas(2),
  prova: d("2026-03-21"),
  hoje: d("2026-03-16"),
  agora: 7 * 60,
  minutosPorDia: 30,
  dias: [0, 1, 2, 3, 4, 5, 6],
  faixa: FAIXA_PADRAO,
  ocupados: [],
  mantidas: [],
  ...mudancas,
});

function calculada(entrada: PedidoDePlano) {
  const resultado = distribuir(entrada);
  if (resultado.situacao !== "calculada") throw new Error("Não calculou.");
  return resultado;
}
const resumo = (sessoes: readonly Sessao[]) =>
  sessoes.map(({ data, inicio, minutos, tipo, aulaId, parte, partes }) => [
    data.slice(5),
    `${String(Math.floor(inicio / 60)).padStart(2, "0")}:${String(inicio % 60).padStart(2, "0")}`,
    minutos,
    aulaId ?? tipo,
    ...(partes > 1 ? [`${parte} de ${partes}`] : []),
  ]);

/** Nenhum dia passa do limite, nada cai em compromisso, dia fora ou faixa, nem fica curto. */
function conferir(entrada: PedidoDePlano, sessoes: readonly Sessao[]) {
  const porDia = new Map<string, number>();
  for (const { data, minutos } of [...entrada.mantidas, ...sessoes])
    porDia.set(data, (porDia.get(data) ?? 0) + minutos);
  for (const total of porDia.values()) expect(total).toBeLessThanOrEqual(entrada.minutosPorDia);
  for (const { data, inicio, minutos } of sessoes) {
    expect(minutos).toBeGreaterThanOrEqual(10);
    expect(entrada.dias).toContain(new Date(`${data}T00:00:00Z`).getUTCDay());
    expect(inicio).toBeGreaterThanOrEqual(entrada.faixa.inicio);
    expect(inicio + minutos).toBeLessThanOrEqual(entrada.faixa.fim);
    for (const outro of [...entrada.ocupados, ...entrada.mantidas]) {
      const fim = "fim" in outro ? outro.fim : outro.inicio + outro.minutos;
      if (outro.data === data) expect(inicio + minutos <= outro.inicio || inicio >= fim).toBe(true);
    }
  }
}

describe("com a agenda vazia", () => {
  it("põe as aulas na ordem, a revisão do fim depois e a outra na véspera", () => {
    const { sessoes, faltam } = calculada(pedido());
    expect(faltam).toBe(0);
    expect(resumo(sessoes)).toEqual([
      ["03-16", "08:00", 30, "aula-1"],
      ["03-17", "08:00", 30, "aula-2"],
      ["03-18", "08:00", 30, "revisao_fim"],
      ["03-20", "21:30", 30, "revisao_vespera"],
    ]);
  });

  it("vira o mês sem pular nem repetir dia", () => {
    const entrada = pedido({ hoje: d("2027-01-29"), prova: d("2027-02-03"), aulas: aulas(3) });
    const { sessoes } = calculada(entrada);
    expect(sessoes.map(({ data }) => data)).toEqual([
      "2027-01-29",
      "2027-01-30",
      "2027-01-31",
      "2027-02-01",
      "2027-02-02",
    ]);
  });

  it("divide a aula maior que o tempo do dia, sem sessão de menos de 10 minutos", () => {
    const { sessoes } = calculada(pedido({ aulas: aulas(1, 65) }));
    expect(resumo(sessoes).slice(0, 3)).toEqual([
      ["03-16", "08:00", 30, "aula-1", "1 de 3"],
      ["03-17", "08:00", 25, "aula-1", "2 de 3"],
      ["03-18", "08:00", 10, "aula-1", "3 de 3"],
    ]);
  });

  it("não marca hoje no que já passou", () => {
    const [primeira] = calculada(pedido({ agora: 13 * 60 + 2 })).sessoes;
    expect(primeira?.inicio).toBe(13 * 60 + 5);
  });

  it("não calcula para prova de hoje ou passada", () => {
    for (const prova of ["2026-03-16", "2026-03-15"]) {
      expect(distribuir(pedido({ prova: d(prova) }))).toEqual({ situacao: "prova_passada" });
    }
  });
});

describe("com a agenda cheia", () => {
  const ocupados = ["2026-03-16", "2026-03-17", "2026-03-18", "2026-03-19", "2026-03-20"].flatMap(
    (data) => [
      { data: d(data), inicio: 0, fim: 12 * 60 },
      { data: d(data), inicio: 12 * 60 + 20, fim: 19 * 60 },
      { data: d(data), inicio: 20 * 60, fim: 24 * 60 },
    ],
  );

  it("respeita compromissos, o limite do dia e os dias escolhidos", () => {
    const entrada = pedido({ ocupados, aulas: aulas(4), minutosPorDia: 50, dias: [1, 3, 5] });
    const { sessoes } = calculada(entrada);
    conferir(entrada, sessoes);
    expect(new Set(sessoes.map(({ data }) => data))).toEqual(
      new Set(["2026-03-16", "2026-03-18", "2026-03-20"]),
    );
  });

  it("diz quanto falta quando não cabe, sem esconder conteúdo", () => {
    // Dez dias de 40 minutos são 400; 18 aulas de 30 e as duas revisões são 600.
    const entrada = pedido({ prova: d("2026-03-26"), aulas: aulas(18), minutosPorDia: 40 });
    const { sessoes, sobras, faltam } = calculada(entrada);
    conferir(entrada, sessoes);
    expect(faltam).toBe(200);
    const coberto = [...sessoes, ...sobras].reduce((soma, { minutos }) => soma + minutos, 0);
    expect(coberto).toBe(600);
    expect(sobras.map(({ aulaId, tipo }) => aulaId ?? tipo)).toContain("aula-18");
    expect(minutosQueResolvem(entrada)).toBe(60);
  });

  it("sem dia livre antes da prova, tudo fica de fora e nenhum tempo resolve", () => {
    const entrada = pedido({ prova: d("2026-03-18"), dias: [6] });
    expect(calculada(entrada)).toMatchObject({ sessoes: [], faltam: 120 });
    expect(minutosQueResolvem(entrada)).toBeNull();
  });
});

describe("replanejar", () => {
  const fixada = {
    data: d("2026-03-19"),
    inicio: 8 * 60,
    minutos: 30,
    tipo: "aula" as const,
    aulaId: "aula-2",
  };

  it("mantém a sessão fixada onde está e distribui só o que falta", () => {
    const entrada = pedido({ hoje: d("2026-03-18"), prova: d("2026-03-23"), mantidas: [fixada] });
    const { sessoes, faltam } = calculada(entrada);
    conferir(entrada, sessoes);
    expect(faltam).toBe(0);
    // A aula 2 já tem a sessão dela, e a revisão do fim vem depois da aula fixada.
    expect(resumo(sessoes)).toEqual([
      ["03-18", "08:00", 30, "aula-1"],
      ["03-20", "08:00", 30, "revisao_fim"],
      ["03-22", "21:30", 30, "revisao_vespera"],
    ]);
  });

  it("uma aula fixada em parte recebe só os minutos que faltam", () => {
    const entrada = pedido({ aulas: aulas(2, 45), mantidas: [{ ...fixada, minutos: 30 }] });
    const { sessoes } = calculada(entrada);
    const daSegunda = sessoes.filter(({ aulaId }) => aulaId === "aula-2");
    expect(daSegunda.reduce((soma, { minutos }) => soma + minutos, 0)).toBe(15);
    expect(daSegunda.map(({ parte, partes }) => `${parte} de ${partes}`)).toEqual(["1 de 2"]);
  });
});
