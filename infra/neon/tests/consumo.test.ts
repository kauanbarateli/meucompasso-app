import { describe, expect, it } from "vitest";
import {
  type Acesso,
  acompanharContador,
  ateOTeto,
  cabemNaFranquia,
  executar,
  HORA,
  MINUTO,
  msAcordado,
  PERFIL,
  planejar,
  projetar,
} from "../consumo.ts";

const DIA = 24 * HORA;

/** Instantes de `inicio` até antes de `fim`, de `passo` em `passo`. */
const aCada = (passo: number, inicio: number, fim: number) =>
  Array.from({ length: Math.ceil((fim - inicio) / passo) }, (_, n) => inicio + n * passo);

describe("tempo acordado", () => {
  it("cada consulta segura o banco por cinco minutos, e janelas sobrepostas contam uma vez", () => {
    expect(msAcordado([0])).toBe(5 * MINUTO);
    expect(msAcordado([0, 2 * MINUTO])).toBe(7 * MINUTO);
    expect(msAcordado([20 * MINUTO, 0])).toBe(10 * MINUTO);
    expect(msAcordado([])).toBe(0);
  });

  // As três linhas de validacao.md, "Quanto tempo o banco fica acordado".
  it.each([
    ["produto parado, só a reserva da fila", 0, 122, 30],
    ["alguém usando 8 horas, e a reserva no resto", 8, 324, 81],
    ["alguém usando 16 horas, e a reserva no resto", 16, 527, 132],
  ])("reproduz a projeção: %s", (_, horas, porMes, daFranquia) => {
    const reserva = aCada(30 * MINUTO, horas * HORA, DIA);
    const uso = aCada(5 * MINUTO, 0, horas * HORA);

    const resultado = projetar([...uso, ...reserva], 1);

    expect(Math.round(resultado.horasPorMes)).toBe(porMes);
    expect(Math.round(resultado.daFranquia * 100)).toBe(daFranquia);
  });
});

describe("uso simulado", () => {
  const horario = (acesso: Acesso) => (acesso.em % DIA) / HORA;

  it("a mesma semente dá o mesmo plano, em ordem", () => {
    const plano = planejar({ pessoas: 3, dias: 2, semente: 7 });

    expect(planejar({ pessoas: 3, dias: 2, semente: 7 })).toEqual(plano);
    expect(planejar({ pessoas: 3, dias: 2, semente: 8 })).not.toEqual(plano);
    expect(plano.map((a) => a.em)).toEqual(plano.map((a) => a.em).sort((x, y) => x - y));
    expect(plano.every((a) => a.em >= 0 && a.em < 2 * DIA)).toBe(true);
  });

  it("sem ninguém, sobra a reserva da fila, de dia e de noite", () => {
    const plano = planejar({ pessoas: 0, dias: 7, semente: 1 });

    expect(plano).toHaveLength(7 * 48);
    expect(plano.every((a) => a.tipo === "reserva" && a.pessoa === null)).toBe(true);
  });

  it("a pessoa só usa dentro do dia do perfil, pergunta e grava", () => {
    const plano = planejar({ pessoas: 1, dias: 7, semente: 3 }).filter((a) => a.pessoa !== null);

    expect(plano.every((a) => horario(a) >= PERFIL.inicioDoDia)).toBe(true);
    expect(plano.every((a) => horario(a) < PERFIL.fimDoDia)).toBe(true);
    expect(new Set(plano.map((a) => a.tipo))).toEqual(new Set(["consultar", "gravar"]));
  });

  it("acrescentar gente não muda o dia de quem já estava", () => {
    const um = planejar({ pessoas: 1, dias: 3, semente: 5 }).filter((a) => a.pessoa === 0);
    const dez = planejar({ pessoas: 10, dias: 3, semente: 5 }).filter((a) => a.pessoa === 0);

    expect(dez).toEqual(um);
  });

  it("diz quantas pessoas cabem: com mais uma, passa da franquia", () => {
    const cabem = cabemNaFranquia({ dias: 7, semente: 1 });
    const horas = (pessoas: number) =>
      projetar(
        planejar({ pessoas, dias: 7, semente: 1 }).map((a) => a.em),
        7,
      ).daFranquia;

    expect(cabem).toBeGreaterThan(0);
    expect(horas(cabem as number)).toBeLessThanOrEqual(1);
    expect(horas((cabem as number) + 1)).toBeGreaterThan(1);
  });
});

describe("teto de gasto", () => {
  it("corta o plano antes de o banco passar do tempo que cabe no teto", () => {
    // Um acesso isolado a cada hora: cinco minutos de pé cada um, 0,25 CU.
    const plano: Acesso[] = aCada(HORA, 0, 10 * HORA).map((em) => ({
      em,
      pessoa: null,
      tipo: "reserva",
    }));

    expect(ateOTeto(plano, (3 * 5 * 0.25) / 60)).toEqual(plano.slice(0, 3));
    expect(ateOTeto(plano, 5)).toEqual(plano);
  });

  it.each([Number.NaN, 0, -1, Number.POSITIVE_INFINITY])(
    "recusa o teto %s, que viraria sem teto ou sem plano",
    (teto) => {
      expect(() => ateOTeto(planejar({ pessoas: 1, dias: 1, semente: 1 }), teto)).toThrow(/teto/);
    },
  );
});

describe("contador do Neon, que anda com atraso", () => {
  function contador(ativoPorLeitura: number[]) {
    let agora = 0;
    let n = 0;
    return {
      agora: () => agora,
      esperar: async (ms: number) => {
        agora += ms;
      },
      ler: async () => ({
        ativo_s: ativoPorLeitura[Math.min(n++, ativoPorLeitura.length - 1)] ?? 0,
      }),
    };
  }

  it("não para no primeiro número: espera alcançar o previsto e guarda cada leitura", async () => {
    const leituras = await acompanharContador(1_000, contador([0, 400, 400, 990]));

    expect(leituras.map((l) => [l.atrasoMin, l.ativo_s])).toEqual([
      [0, 0],
      [5, 400],
      [10, 400],
      [15, 990],
    ]);
  });

  it("desiste depois de uma hora, com o que viu", async () => {
    const leituras = await acompanharContador(1_000, contador([400]));

    expect(leituras.at(-1)).toEqual({ atrasoMin: 60, ativo_s: 400 });
    expect(leituras).toHaveLength(13);
  });
});

describe("execução do plano", () => {
  function relogioDeMentira() {
    let agora = 1_000;
    return {
      agora: () => agora,
      esperar: async (ms: number) => {
        agora += ms;
      },
    };
  }
  const plano: Acesso[] = [
    { em: 0, pessoa: 0, tipo: "consultar" },
    { em: 6 * MINUTO, pessoa: 0, tipo: "gravar" },
    { em: 30 * MINUTO, pessoa: null, tipo: "reserva" },
  ];

  it("faz cada acesso na hora dele e conta o que falhou, sem parar", async () => {
    const relogio = relogioDeMentira();
    const feitos: [number, string][] = [];

    const resultado = await executar(plano, {
      ...relogio,
      fazer: async (acesso) => {
        feitos.push([relogio.agora() - 1_000, acesso.tipo]);
        if (acesso.tipo === "gravar") throw new Error("recusado");
      },
    });

    expect(feitos).toEqual([
      [0, "consultar"],
      [6 * MINUTO, "gravar"],
      [30 * MINUTO, "reserva"],
    ]);
    expect(resultado).toEqual({ feitos: 2, falhas: 1 });
  });
});
