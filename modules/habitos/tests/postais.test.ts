/** O postal de cada hábito sai do histórico: nada é guardado, e corrigir um dia o corrige. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, diaCivilDe, fuso, instante, somarDias } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  diaDoPostal,
  type Habito,
  type HabitoGuardado,
  montarRotina,
  montarSemana,
  sequencia,
} from "../dominio.ts";

const dia = diaCivil;

// 02/03/2026 é uma segunda.
const PRIMEIRA = dia("2026-03-02");
/** A segunda da semana `n`, contando de 1. */
const semana = (n: number) => somarDias(PRIMEIRA, 7 * (n - 1));
/** O dia `d` da semana `n`: 0 é a segunda. */
const em = (n: number, d: number) => somarDias(semana(n), d);
/** Os mesmos dias da semana em cada semana dada. */
const feitas = (semanas: number[], ...dias: number[]) =>
  semanas.flatMap((n) => dias.map((d) => em(n, d)));

const habito = (marcas: DiaCivil[], mudancas: Partial<Habito> = {}): Habito => ({
  inicio: PRIMEIRA,
  metas: [{ desde: PRIMEIRA, vezes: 2 }],
  paradas: [],
  marcas: new Set(marcas),
  ...mudancas,
});

describe("o postal sai no dia que fecha a quarta semana seguida", () => {
  it("é o dia em que a meta dessa semana se completou, e o que vem depois não o move", () => {
    const marcas = [...feitas([1, 2, 3, 4], 0, 2), em(4, 4)];

    expect(diaDoPostal(habito(marcas), dia("2026-04-10"))).toBe("2026-03-25");
  });

  it("sai assim que a quarta semana cumpre, com ela ainda correndo", () => {
    const antes = [...feitas([1, 2, 3], 0, 2), em(4, 0)];

    expect(diaDoPostal(habito(antes), em(4, 1))).toBeNull();
    expect(diaDoPostal(habito([...antes, em(4, 2)]), em(4, 2))).toBe("2026-03-25");
  });

  it("é um só por hábito, mesmo com mais semanas seguidas", () => {
    const oito = habito(feitas([1, 2, 3, 4, 5, 6, 7, 8], 0, 2));

    expect(diaDoPostal(oito, em(8, 6))).toBe("2026-03-25");
  });

  it("uma semana sem a meta recomeça a conta", () => {
    const quase = [...feitas([1, 2, 3], 0, 2), em(4, 0)];

    expect(diaDoPostal(habito([...quase, ...feitas([5, 6, 7], 0, 2)]), em(8, 0))).toBeNull();
    expect(diaDoPostal(habito([...quase, ...feitas([5, 6, 7, 8], 0, 2)]), em(8, 6))).toBe(
      "2026-04-22",
    );
  });

  it("quebrar a sequência depois não o tira", () => {
    const ganhou = habito(feitas([1, 2, 3, 4], 0, 2));

    expect(sequencia(ganhou, em(8, 0)).semanas).toBe(0);
    expect(diaDoPostal(ganhou, em(8, 0))).toBe("2026-03-25");
  });

  it("a semana pausada não soma nem quebra", () => {
    const marcas = feitas([1, 2, 4, 5], 0, 2);
    const pausado = habito(marcas, {
      paradas: [{ motivo: "pausa", de: em(3, 0), ate: em(4, 0) }],
    });

    expect(diaDoPostal(habito(marcas), em(6, 0))).toBeNull();
    expect(montarSemana(pausado, semana(3), em(6, 0)).resultado).toBe("pausada");
    expect(diaDoPostal(pausado, em(6, 0))).toBe("2026-04-01");
  });
});

describe("a meta que mudou", () => {
  const marcas = feitas([1, 2, 3, 4], 0, 2);
  const comMeta = (desde: DiaCivil, vezes: number, mais: DiaCivil[] = []) =>
    habito([...marcas, ...mais], {
      metas: [
        { desde: PRIMEIRA, vezes: 2 },
        { desde, vezes },
      ],
    });

  it("numa semana seguinte, não mexe no postal ganho", () => {
    expect(diaDoPostal(comMeta(semana(5), 5), em(5, 0))).toBe("2026-03-25");
  });

  // A meta nova vale para a semana inteira em que foi gravada.
  it("na própria quarta semana, tira, devolve ou adianta o postal", () => {
    expect(diaDoPostal(comMeta(semana(4), 3), em(4, 3))).toBeNull();
    expect(diaDoPostal(comMeta(semana(4), 3, [em(4, 4)]), em(4, 4))).toBe("2026-03-27");
    expect(diaDoPostal(comMeta(semana(4), 1), em(4, 3))).toBe("2026-03-23");
  });
});

it("corrigir um registro tira, devolve ou muda o dia do postal", () => {
  const hoje = em(6, 0);
  const marcas = feitas([1, 2, 3, 4], 0, 2);
  const sem = (fora: DiaCivil) => marcas.filter((marca) => marca !== fora);

  expect(diaDoPostal(habito(marcas), hoje)).toBe("2026-03-25");
  expect(diaDoPostal(habito(sem(em(2, 2))), hoje)).toBeNull();
  expect(diaDoPostal(habito([...sem(em(2, 2)), em(2, 3)]), hoje)).toBe("2026-03-25");
  expect(diaDoPostal(habito([...sem(em(4, 2)), em(4, 3)]), hoje)).toBe("2026-03-26");
});

it("a virada de fuso não tira o postal de quem marcou um dia que ali ainda não chegou", () => {
  // Segunda, 2h30 em Lisboa; ainda domingo, 23h30, em São Paulo.
  const agora = instante("2026-03-23T02:30:00Z");
  const marcado = habito([...feitas([1, 2, 3], 0), em(4, 0)], {
    metas: [{ desde: PRIMEIRA, vezes: 1 }],
  });

  for (const regiao of ["Europe/Lisbon", "America/Sao_Paulo"]) {
    expect(diaDoPostal(marcado, diaCivilDe(agora, fuso(regiao)))).toBe("2026-03-23");
  }
  // A sequência é a da semana em que o aparelho está; o postal vem do que foi registrado.
  expect(sequencia(marcado, diaCivilDe(agora, fuso("America/Sao_Paulo"))).semanas).toBe(3);
});

describe("os postais da rotina", () => {
  const guardado = (
    id: string,
    nome: string,
    mudancas: Partial<HabitoGuardado>,
  ): HabitoGuardado => ({
    id: id as Id,
    version: 1,
    nome,
    icone: "book",
    inicio: PRIMEIRA,
    metas: [{ desde: PRIMEIRA, vezes: 1 }],
    paradas: [],
    marcas: [],
    ...mudancas,
  });
  const rotinaEm = (hoje: DiaCivil, habitos: HabitoGuardado[]) =>
    montarRotina({ hoje, fuso: fuso("America/Sao_Paulo"), habitos });

  it("o dia contado pelo estudo vale como o marcado à mão", () => {
    const estudar = (estudo: DiaCivil[]) =>
      rotinaEm(em(6, 0), [
        guardado("estudar", "Estudar", {
          metas: [{ desde: PRIMEIRA, vezes: 2 }],
          marcas: feitas([1, 2, 3, 4], 0),
          estudo,
        }),
      ]);

    expect(estudar(feitas([1, 2, 3, 4], 2)).postais).toEqual([
      { habito: "estudar", nome: "Estudar", icone: "book", dia: "2026-03-25" },
    ]);
    // O mesmo dia à mão e por estudo conta uma vez só.
    expect(estudar(feitas([1, 2, 3, 4], 0)).postais).toEqual([]);
  });

  it("arquivado e pausado mantêm o postal, na ordem em que foram ganhos", () => {
    const desde = (n: number): Partial<HabitoGuardado> => ({
      inicio: semana(n),
      metas: [{ desde: semana(n), vezes: 1 }],
      marcas: feitas([n, n + 1, n + 2, n + 3], 0),
    });

    const rotina = rotinaEm(em(8, 0), [
      guardado("a-depois", "Depois", desde(3)),
      guardado("b-antes", "Antes", {
        ...desde(1),
        paradas: [{ motivo: "arquivo", de: em(5, 0), ate: null }],
      }),
      guardado("c-pausado", "Pausado", {
        ...desde(1),
        paradas: [{ motivo: "pausa", de: em(6, 0), ate: null }],
      }),
    ]);

    expect(rotina.arquivados.map(({ id }) => id)).toEqual(["b-antes"]);
    expect(rotina.postais.map((postal) => [postal.habito, postal.dia])).toEqual([
      ["b-antes", "2026-03-23"],
      ["c-pausado", "2026-03-23"],
      ["a-depois", "2026-04-06"],
    ]);
  });
});
