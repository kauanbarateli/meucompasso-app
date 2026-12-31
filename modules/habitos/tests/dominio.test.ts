import type { Id } from "@app/base/identificadores";
import { diaCivil, fuso } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  diasDaSemana,
  type Habito,
  montarRotina,
  montarSemana,
  recusaDoHabito,
  segundaDaSemana,
  semanaAplicavel,
  sequencia,
  situacaoDoDia,
} from "../dominio.ts";

const dia = diaCivil;

// 16/03/2026 é uma segunda.
const SEMANA = dia("2026-03-16");

const habito = (mudancas: Partial<Habito> = {}): Habito => ({
  inicio: SEMANA,
  metas: [{ desde: SEMANA, vezes: 3 }],
  paradas: [],
  marcas: new Set(),
  ...mudancas,
});

const marcas = (...dias: string[]) => new Set(dias.map(dia));
const pausa = (de: string, ate: string | null = null) => ({
  motivo: "pausa" as const,
  de: dia(de),
  ate: ate === null ? null : dia(ate),
});

describe("a semana começa na segunda", () => {
  it.each([
    ["2026-03-16", "2026-03-16"],
    ["2026-03-22", "2026-03-16"],
    ["2026-03-23", "2026-03-23"],
    ["2026-01-01", "2025-12-29"],
    ["2028-03-01", "2028-02-28"],
  ])("o dia %s está na semana de %s", (qualquer, segunda) => {
    expect(segundaDaSemana(dia(qualquer))).toBe(segunda);
  });

  it("vai da segunda ao domingo, atravessando o mês", () => {
    expect(diasDaSemana(dia("2026-03-30"))).toEqual([
      "2026-03-30",
      "2026-03-31",
      "2026-04-01",
      "2026-04-02",
      "2026-04-03",
      "2026-04-04",
      "2026-04-05",
    ]);
  });
});

describe("meta da semana", () => {
  it("com três vezes e duas marcas, marcar hoje cumpre a meta", () => {
    const hoje = dia("2026-03-19");
    const antes = habito({ marcas: marcas("2026-03-16", "2026-03-17") });
    expect(montarSemana(antes, SEMANA, hoje)).toMatchObject({
      meta: 3,
      feitas: 2,
      resultado: "em_andamento",
    });

    const depois = habito({ marcas: marcas("2026-03-16", "2026-03-17", "2026-03-19") });

    expect(montarSemana(depois, SEMANA, hoje)).toMatchObject({ feitas: 3, resultado: "cumprida" });
  });

  it("semana que terminou sem a meta não foi cumprida", () => {
    const semana = montarSemana(
      habito({ marcas: marcas("2026-03-16") }),
      SEMANA,
      dia("2026-03-23"),
    );

    expect(semana).toMatchObject({ feitas: 1, resultado: "nao_cumprida" });
  });

  it("a marca de outra semana não conta nesta", () => {
    const semana = montarSemana(
      habito({ marcas: marcas("2026-03-23") }),
      SEMANA,
      dia("2026-03-24"),
    );

    expect(semana.feitas).toBe(0);
  });
});

describe("meta com vigência", () => {
  // A meta mudou na quarta, 25/03: passa a valer para a semana inteira em que mudou.
  const QUARTA = dia("2026-03-25");
  const mudado = habito({
    metas: [
      { desde: SEMANA, vezes: 3 },
      { desde: dia("2026-03-23"), vezes: 5 },
    ],
    marcas: marcas("2026-03-16", "2026-03-18", "2026-03-20", "2026-03-23", "2026-03-24"),
  });

  it("a semana passada mantém a meta antiga e continua cumprida", () => {
    expect(montarSemana(mudado, SEMANA, QUARTA)).toMatchObject({
      meta: 3,
      feitas: 3,
      resultado: "cumprida",
    });
  });

  it("a semana em que mudou já conta com a meta nova", () => {
    expect(montarSemana(mudado, dia("2026-03-23"), QUARTA)).toMatchObject({
      meta: 5,
      feitas: 2,
      resultado: "em_andamento",
    });
  });
});

describe("pausa", () => {
  const HOJE = dia("2026-03-30");
  const daSemana = (paradas: Habito["paradas"], ...feitas: string[]) =>
    montarSemana(habito({ paradas, marcas: marcas(...feitas) }), SEMANA, HOJE);

  it("semana inteira parada não é falha nem sucesso", () => {
    expect(daSemana([pausa("2026-03-16", "2026-03-23")]).resultado).toBe("pausada");
  });

  it("pausa no meio da semana sem a meta não vira falha", () => {
    expect(daSemana([pausa("2026-03-19")], "2026-03-16").resultado).toBe("pausada");
  });

  it("pausa no meio da semana não tira a meta já cumprida", () => {
    const semana = daSemana([pausa("2026-03-19")], "2026-03-16", "2026-03-17", "2026-03-18");

    expect(semana.resultado).toBe("cumprida");
  });

  it("a pausa que terminou antes da semana não a afeta", () => {
    expect(daSemana([pausa("2026-03-09", "2026-03-16")]).resultado).toBe("nao_cumprida");
  });

  it("retomado na semana corrente, ela volta a andar; parado hoje, está pausada", () => {
    const quinta = dia("2026-03-19");
    const retomado = habito({ paradas: [pausa("2026-03-16", "2026-03-18")] });
    const parado = habito({ paradas: [pausa("2026-03-19")] });

    expect(montarSemana(retomado, SEMANA, quinta).resultado).toBe("em_andamento");
    expect(montarSemana(parado, SEMANA, quinta).resultado).toBe("pausada");
  });
});

describe("situação de cada dia", () => {
  const hoje = dia("2026-03-19");

  it("diz o que dá para fazer em cada dia da semana", () => {
    const semana = montarSemana(
      habito({ paradas: [pausa("2026-03-18", "2026-03-19")], marcas: marcas("2026-03-17") }),
      SEMANA,
      hoje,
    );

    expect(semana.dias.map(({ situacao }) => situacao)).toEqual([
      "livre",
      "marcado",
      "pausado",
      "livre",
      "futuro",
      "futuro",
      "futuro",
    ]);
  });

  it("vale desde a segunda da semana em que o hábito nasceu, e nada antes dela", () => {
    const novo = habito({ inicio: dia("2026-03-18") });

    expect(situacaoDoDia(novo, dia("2026-03-16"), hoje)).toBe("livre");
    expect(situacaoDoDia(novo, dia("2026-03-15"), hoje)).toBe("antes");
  });

  it("marca feita antes da pausa continua marcada", () => {
    const parado = habito({ paradas: [pausa("2026-03-19")], marcas: marcas("2026-03-19") });

    expect(situacaoDoDia(parado, hoje, hoje)).toBe("marcado");
  });
});

describe("sequência", () => {
  // Uma vez por semana: a marca de cada segunda cumpre a semana dela.
  const doComeco = (mudancas: Partial<Habito>) =>
    habito({
      inicio: dia("2026-03-02"),
      metas: [{ desde: dia("2026-03-02"), vezes: 1 }],
      ...mudancas,
    });

  it("conta as semanas seguidas com a meta cumprida e para na que falhou", () => {
    const doHabito = doComeco({ marcas: marcas("2026-03-02", "2026-03-16", "2026-03-23") });

    expect(sequencia(doHabito, dia("2026-03-31"))).toEqual({ primeiraSemana: false, semanas: 2 });
  });

  it("a semana que corre só soma quando cumpre, e não quebra antes de acabar", () => {
    const antes = doComeco({ marcas: marcas("2026-03-02", "2026-03-09") });
    const depois = doComeco({ marcas: marcas("2026-03-02", "2026-03-09", "2026-03-16") });

    expect(sequencia(antes, dia("2026-03-22")).semanas).toBe(2);
    expect(sequencia(depois, dia("2026-03-22")).semanas).toBe(3);
  });

  it("a semana pausada não soma nem quebra", () => {
    const doHabito = doComeco({
      marcas: marcas("2026-03-02", "2026-03-16"),
      paradas: [pausa("2026-03-09", "2026-03-16")],
    });

    expect(sequencia(doHabito, dia("2026-03-17")).semanas).toBe(2);
  });

  it("a meta que mudou não mexe nas semanas que já passaram", () => {
    const doHabito = doComeco({
      metas: [
        { desde: dia("2026-03-02"), vezes: 1 },
        { desde: dia("2026-03-16"), vezes: 5 },
      ],
      marcas: marcas("2026-03-02", "2026-03-09"),
    });

    expect(sequencia(doHabito, dia("2026-03-18")).semanas).toBe(2);
  });

  it("diz que é a primeira semana enquanto ela corre", () => {
    const novo = habito({ inicio: dia("2026-03-18") });

    expect(sequencia(novo, dia("2026-03-22"))).toEqual({ primeiraSemana: true, semanas: 0 });
    expect(sequencia(novo, dia("2026-03-23"))).toEqual({ primeiraSemana: false, semanas: 0 });
  });
});

describe("a rotina", () => {
  // Os dados do quadro 21-2879, na terça 16/03: 4 de 14 registros e 2 de 4 hábitos hoje.
  const guardado = (nome: string, vezes: number, ...feitas: string[]) => ({
    id: nome as Id,
    version: 1,
    nome,
    icone: "target" as const,
    inicio: dia("2026-03-08"),
    metas: [{ desde: dia("2026-03-02"), vezes }],
    paradas: [] as Habito["paradas"],
    marcas: feitas.map(dia),
  });
  const HOJE = dia("2026-03-17");
  const linhas = {
    hoje: HOJE,
    fuso: fuso("America/Sao_Paulo"),
    habitos: [
      guardado("Caminhar", 3, "2026-03-16", "2026-03-17"),
      guardado("Ler", 5, "2026-03-16"),
      guardado("Estudar", 3, "2026-03-17"),
      guardado("Meditar", 3),
    ],
  };

  it("soma o dia, a meta da semana e o mês a partir das mesmas marcas", () => {
    const rotina = montarRotina(linhas);

    expect(rotina).toMatchObject({
      segunda: "2026-03-16",
      hoje: "2026-03-17",
      marcadosHoje: 2,
      habitosHoje: 4,
      meta: { feitos: 4, total: 14, percentual: 29 },
    });
    expect(rotina.mes.registros).toBe(4);
    expect(rotina.mes.dias).toHaveLength(31);
    expect(rotina.mes.dias[15]).toEqual({ dia: "2026-03-16", registros: 2, futuro: false });
    expect(rotina.mes.dias[17]).toEqual({ dia: "2026-03-18", registros: 0, futuro: true });
    expect(rotina.habitos.map(({ nome, feitas, meta }) => [nome, feitas, meta])).toEqual([
      ["Caminhar", 2, 3],
      ["Ler", 1, 5],
      ["Estudar", 1, 3],
      ["Meditar", 0, 3],
    ]);
  });

  it("o que passa da meta não infla o total", () => {
    const rotina = montarRotina({
      ...linhas,
      habitos: [guardado("Caminhar", 1, "2026-03-16", "2026-03-17")],
    });

    expect(rotina.meta).toEqual({ feitos: 1, total: 1, percentual: 100 });
  });

  it("o parado aparece como parado e não entra na meta nem no dia", () => {
    const parado = { ...guardado("Ler", 5), paradas: [pausa("2026-03-16")] };
    const rotina = montarRotina({ ...linhas, habitos: [parado, guardado("Meditar", 3)] });

    expect(rotina.habitos[0]).toMatchObject({ pausado: true, resultado: "pausada" });
    expect(rotina).toMatchObject({ habitosHoje: 1, meta: { total: 3 } });
  });

  it("o arquivado sai da rotina, fica na lista dele e o que marcou continua no mês", () => {
    const arquivado = {
      ...guardado("Ler", 5, "2026-03-16"),
      paradas: [{ motivo: "arquivo" as const, de: HOJE, ate: null }],
    };
    const rotina = montarRotina({ ...linhas, habitos: [arquivado] });

    expect(rotina.habitos).toEqual([]);
    expect(rotina.arquivados).toEqual([{ id: "Ler", version: 1, nome: "Ler", icone: "target" }]);
    expect(rotina.mes.registros).toBe(1);
    expect(rotina.meta).toEqual({ feitos: 0, total: 0, percentual: null });
  });
});

describe("antes da estreia", () => {
  // Criado na segunda num fuso à frente e lido quando, no fuso de agora, ainda é domingo.
  const VESPERA = dia("2026-03-15");
  const linhas = {
    hoje: VESPERA,
    fuso: fuso("America/Los_Angeles"),
    habitos: [
      {
        ...habito(),
        id: "novo" as Id,
        version: 1,
        nome: "Caminhar",
        icone: "target" as const,
        marcas: [SEMANA],
      },
    ],
  };

  it("a semana da estreia é a mais antiga que existe", () => {
    expect(semanaAplicavel(SEMANA, VESPERA)).toBe(SEMANA);
    expect(semanaAplicavel(dia("2026-03-18"), dia("2026-03-24"))).toBe("2026-03-23");
  });

  it("nada conta nem é cumprido, e a linha diz quando começa, com a meta da estreia", () => {
    const rotina = montarRotina(linhas);

    expect(rotina.habitos[0]).toMatchObject({
      comecaEm: SEMANA,
      meta: 3,
      feitas: 0,
      resultado: "por_comecar",
    });
    expect(rotina.habitos[0]?.dias.every(({ situacao }) => situacao === "antes")).toBe(true);
    expect(rotina).toMatchObject({
      habitosHoje: 0,
      marcadosHoje: 0,
      meta: { feitos: 0, total: 0, percentual: null },
    });
  });

  it("uma semana anterior não é cumprida, e a marca segue no mês", () => {
    const anterior = montarSemana(habito(), dia("2026-03-09"), SEMANA);

    expect(anterior).toMatchObject({ meta: 0, feitas: 0, resultado: "por_comecar" });
    const rotina = montarRotina(linhas);
    expect(rotina.mes.dias.find(({ dia }) => dia === SEMANA)?.registros).toBe(1);
  });

  it("mesmo na semana da estreia, hoje fica fora da conta e não recebe marca", () => {
    // Criado na terça em Tóquio e lido quando, no fuso de agora, ainda é segunda.
    const terca = dia("2026-03-17");
    const rotina = montarRotina({
      ...linhas,
      hoje: SEMANA,
      habitos: linhas.habitos.map((novo) => ({ ...novo, inicio: terca, marcas: [] })),
    });

    expect(rotina.habitos[0]).toMatchObject({ comecaEm: terca, meta: 3 });
    expect(rotina.habitos[0]?.dias.slice(0, 2).map(({ situacao }) => situacao)).toEqual([
      "antes",
      "futuro",
    ]);
    expect(rotina).toMatchObject({ habitosHoje: 0, marcadosHoje: 0, meta: { total: 3 } });
  });

  it("no dia da estreia em diante, começa nada se diz", () => {
    expect(montarRotina({ ...linhas, hoje: SEMANA }).habitos[0]?.comecaEm).toBeNull();
  });
});

describe("o que se recusa", () => {
  it("recusa nome em branco, sem repetir o que veio", () => {
    expect(recusaDoHabito({ name: "   " })).toBe("O nome não pode ficar em branco.");
    expect(recusaDoHabito({ name: "Ler" })).toBeNull();
    expect(recusaDoHabito({})).toBeNull();
  });
});
