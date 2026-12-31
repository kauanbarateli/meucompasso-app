/** O hábito combinado em dias da semana: a semana, a troca de regra, a sequência, hoje e o postal. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, fuso, somarDias } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  diaDoPostal,
  diasEm,
  type Habito,
  type HabitoGuardado,
  type Meta,
  metaEm,
  montarRotina,
  montarSemana,
  sequencia,
} from "../dominio.ts";

// 02/03/2026 é uma segunda.
const PRIMEIRA = diaCivil("2026-03-02");
/** A segunda da semana `n`, contando de 1. */
const semana = (n: number) => somarDias(PRIMEIRA, 7 * (n - 1));
/** O dia `d` da semana `n`: 0 é a segunda. */
const em = (n: number, d: number) => somarDias(semana(n), d);
/** Os mesmos dias da semana em cada semana dada. */
const feitas = (semanas: number[], ...dias: number[]) =>
  semanas.flatMap((n) => dias.map((d) => em(n, d)));

const [SEG, TER, QUA, QUI, SEX, SAB, DOM] = [0, 1, 2, 3, 4, 5, 6] as const;
/** Um bit por dia: segunda é 1, domingo é 64. */
const bits = (...dias: number[]) => dias.reduce((soma, d) => soma | (1 << d), 0);
const emDias = (n: number, ...dias: number[]): Meta => ({
  desde: semana(n),
  vezes: dias.length,
  escolhidos: bits(...dias),
});
const emVezes = (n: number, vezes: number): Meta => ({ desde: semana(n), vezes });

const habito = (marcas: DiaCivil[], metas: Meta[] = [emDias(1, SEG, QUA, SEX)]): Habito => ({
  inicio: PRIMEIRA,
  metas,
  paradas: [],
  marcas: new Set(marcas),
});

const fora = (lido: { dias: { fora?: boolean }[] }) =>
  lido.dias.flatMap((item, posicao) => (item.fora ? [posicao] : []));

describe("a semana de um hábito com dias escolhidos", () => {
  it("só cumpre com todos os dias combinados marcados, e não com o mesmo tanto em outros", () => {
    const outros = montarSemana(habito(feitas([1], SEG, TER, QUI)), semana(1), em(1, DOM));

    expect(outros).toMatchObject({ meta: 3, feitas: 1, extras: 2, resultado: "em_andamento" });

    const combinados = montarSemana(habito(feitas([1], SEG, QUA, SEX)), semana(1), em(1, DOM));

    expect(combinados).toMatchObject({ meta: 3, feitas: 3, extras: 0, resultado: "cumprida" });
  });

  it("terminada sem um dos dias, não foi cumprida, por mais marcas que tenha fora deles", () => {
    const lida = montarSemana(
      habito(feitas([1], SEG, TER, QUA, QUI, SAB, DOM)),
      semana(1),
      em(2, SEG),
    );

    expect(lida).toMatchObject({ meta: 3, feitas: 2, extras: 4, resultado: "nao_cumprida" });
  });

  it("assinala os dias fora do combinado, que continuam podendo ser marcados", () => {
    const lida = montarSemana(habito([]), semana(1), em(1, DOM));

    expect(fora(lida)).toEqual([TER, QUI, SAB, DOM]);
    expect(lida.dias.map((item) => item.situacao)).toEqual(Array(7).fill("livre"));
  });

  it("com vezes por semana, nenhum dia fica de fora e o que passa da meta é extra", () => {
    const lida = montarSemana(
      habito(feitas([1], SEG, TER, QUA), [emVezes(1, 2)]),
      semana(1),
      em(1, DOM),
    );

    expect(lida).toMatchObject({ meta: 2, feitas: 3, extras: 1, resultado: "cumprida" });
    expect(fora(lida)).toEqual([]);
  });

  it("ignora dias que não batem com o número: foi a versão anterior que mudou a meta", () => {
    // A versão que não conhece os dias grava só o número, por cima da mesma linha.
    const mudado = habito(feitas([1], TER, QUI), [{ ...emDias(1, SEG, QUA, SEX), vezes: 2 }]);
    const lida = montarSemana(mudado, semana(1), em(1, DOM));

    expect(lida).toMatchObject({ meta: 2, feitas: 2, extras: 0, resultado: "cumprida" });
    expect(fora(lida)).toEqual([]);
    expect(diasEm(mudado, em(1, DOM))).toBe(0);
  });
});

describe("trocar a regra não reescreve o passado", () => {
  it("de vezes por semana para dias, a semana anterior segue contando pelo número", () => {
    const trocado = habito(
      [...feitas([1], SEG, TER, QUA), ...feitas([2], SEG, TER, QUA)],
      [emVezes(1, 3), emDias(2, TER, QUI)],
    );
    const hoje = em(2, DOM);

    expect(montarSemana(trocado, semana(1), hoje)).toMatchObject({
      meta: 3,
      feitas: 3,
      resultado: "cumprida",
    });
    expect(fora(montarSemana(trocado, semana(1), hoje))).toEqual([]);
    expect(montarSemana(trocado, semana(2), hoje)).toMatchObject({
      meta: 2,
      feitas: 1,
      extras: 2,
      resultado: "em_andamento",
    });
    expect([diasEm(trocado, em(1, SEG)), diasEm(trocado, em(2, SEG))]).toEqual([0, bits(TER, QUI)]);
  });

  it("de dias para vezes por semana, a semana anterior segue contando pelos dias", () => {
    const trocado = habito(
      [...feitas([1], TER, QUI, SAB), ...feitas([2], TER, QUI)],
      [emDias(1, SEG, QUA, SEX), emVezes(2, 2)],
    );
    const hoje = em(3, SEG);

    expect(montarSemana(trocado, semana(1), hoje).resultado).toBe("nao_cumprida");
    expect(montarSemana(trocado, semana(2), hoje).resultado).toBe("cumprida");
    expect([metaEm(trocado, em(1, SEG)), metaEm(trocado, em(2, SEG))]).toEqual([3, 2]);
  });
});

describe("a sequência e o postal seguem os dias escolhidos", () => {
  it("marcar fora do combinado não quebra a sequência nem a aumenta", () => {
    const duas = habito([...feitas([1, 2], SEG, QUA, SEX), em(2, DOM), em(3, TER)]);

    expect(sequencia(duas, em(3, QUI)).semanas).toBe(2);
  });

  it("uma semana sem um dos dias combinados recomeça a conta", () => {
    const quebrada = habito([
      ...feitas([1], SEG, QUA, SEX),
      ...feitas([2], SEG, QUA, SAB),
      ...feitas([3], SEG, QUA, SEX),
    ]);

    expect(sequencia(quebrada, em(3, DOM)).semanas).toBe(1);
  });

  it("o postal sai no dia combinado que fechou a quarta semana, e não num extra", () => {
    const marcas = [...feitas([1, 2, 3, 4], SEG, QUA, SEX), em(4, TER), em(4, QUI)];

    expect(diaDoPostal(habito(marcas), em(4, DOM))).toBe(em(4, SEX));
  });
});

describe("hoje", () => {
  const guardado = (marcas: DiaCivil[]): HabitoGuardado => ({
    id: "um" as Id,
    version: 1,
    nome: "Alongar",
    icone: "target",
    inicio: PRIMEIRA,
    metas: [emDias(1, SEG, SEX)],
    paradas: [],
    marcas,
  });
  const rotina = (hoje: DiaCivil, marcas: DiaCivil[] = []) =>
    montarRotina({ hoje, fuso: fuso("America/Sao_Paulo"), habitos: [guardado(marcas)] });

  it("só conta o hábito nos dias dele", () => {
    expect(rotina(em(1, SEG))).toMatchObject({ habitosHoje: 1, marcadosHoje: 0 });
    expect(rotina(em(1, TER))).toMatchObject({ habitosHoje: 0, marcadosHoje: 0 });
  });

  it("conta o dia fora do combinado quando ele é marcado", () => {
    expect(rotina(em(1, TER), [em(1, TER)])).toMatchObject({ habitosHoje: 1, marcadosHoje: 1 });
  });

  it("leva os dias, o que foi extra e a meta da semana para quem desenha a rotina", () => {
    const lida = rotina(em(1, QUA), [em(1, SEG), em(1, TER)]);

    expect(lida.habitos[0]).toMatchObject({
      escolhidos: bits(SEG, SEX),
      meta: 2,
      feitas: 1,
      extras: 1,
    });
    expect(lida.meta).toEqual({ feitos: 1, total: 2, percentual: 50 });
  });
});
