/** As contas do cartão (MC19-03): os exemplos do ticket e, sorteado, a soma que nunca se perde. */
import { dividirEmParcelas, somar } from "@app/base/dinheiro";
import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  CATEGORIAS_DE_GASTO,
  calcularFaturas,
  datasDaFatura,
  faturaDaCompra,
  type LancadoNaFatura,
  partesDoPagamento,
  ratear,
  situacaoDaFatura,
} from "../dominio.ts";

const cartao = { fechamento: 25, vencimento: 5 };
const lancado = (mes: string, categoria: LancadoNaFatura["categoria"], valor: number) => ({
  mes,
  categoria,
  valor,
});
/** Paga e devolve as partes e o estado das faturas depois. */
function pagar(itens: LancadoNaFatura[], antes: LancadoNaFatura[], valor: number) {
  const partes = partesDoPagamento(calcularFaturas(itens, antes), valor);
  if (!partes) throw new Error("O valor passa do aberto.");
  return { partes, depois: calcularFaturas(itens, [...antes, ...partes]) };
}
/** Sorteio repetível: o mesmo erro aparece na próxima execução. */
function sorteio(semente: number) {
  let estado = semente;
  return (limite: number) => {
    estado = (estado * 48_271) % 2_147_483_647;
    return estado % limite;
  };
}

describe("a fatura de cada compra", () => {
  it("fechando no 25, 24 de março vence em abril e 25 de março, em maio", () => {
    expect(faturaDaCompra(diaCivil("2027-03-24"), cartao)).toBe("2027-04");
    expect(faturaDaCompra(diaCivil("2027-03-25"), cartao)).toBe("2027-05");
    expect(datasDaFatura("2027-04", cartao)).toEqual({
      mes: "2027-04",
      fecha: "2027-03-25",
      vence: "2027-04-05",
    });
  });

  it("vencimento depois do fechamento é no mesmo mês", () => {
    const outro = { fechamento: 5, vencimento: 15 };
    expect(faturaDaCompra(diaCivil("2027-03-04"), outro)).toBe("2027-03");
    expect(faturaDaCompra(diaCivil("2027-03-05"), outro)).toBe("2027-04");
  });

  it("dia 31 em mês curto usa o último dia", () => {
    const fim = { fechamento: 31, vencimento: 30 };
    expect(datasDaFatura("2027-03", fim)).toMatchObject({
      fecha: "2027-02-28",
      vence: "2027-03-30",
    });
    expect(faturaDaCompra(diaCivil("2027-02-27"), fim)).toBe("2027-03");
    expect(faturaDaCompra(diaCivil("2027-02-28"), fim)).toBe("2027-04");
  });
});

describe("parcelas", () => {
  it("R$ 900 em três vezes dá R$ 300 em abril, maio e junho", () => {
    expect(dividirEmParcelas(90_000, 3)).toEqual([30_000, 30_000, 30_000]);
    expect(faturaDaCompra(diaCivil("2027-03-10"), cartao)).toBe("2027-04");
  });

  it("R$ 100 em três vezes soma exatamente R$ 100, com a sobra na primeira", () => {
    expect(dividirEmParcelas(10_000, 3)).toEqual([3334, 3333, 3333]);
  });

  it("sorteado: a soma das parcelas é o valor da compra", () => {
    const sortear = sorteio(7);
    for (let vez = 0; vez < 500; vez++) {
      const vezes = 1 + sortear(48);
      const total = vezes + sortear(999_999_000);
      expect(somar(dividirEmParcelas(total, vezes))).toBe(total);
    }
  });
});

describe("o pagamento entre categorias", () => {
  const abril = [lancado("2027-04", "alimentacao", 20_000), lancado("2027-04", "educacao", 10_000)];

  it("R$ 150 de R$ 300 entram R$ 100 em mercado e R$ 50 em curso, e R$ 150 seguem em aberto", () => {
    const { partes, depois } = pagar(abril, [], 15_000);
    expect(partes).toEqual([
      lancado("2027-04", "alimentacao", 10_000),
      lancado("2027-04", "educacao", 5000),
    ]);
    expect(depois[0]).toMatchObject({ aberto: 15_000, pago: 15_000 });
  });

  it("R$ 468 em maio fecham abril e maio, com R$ 18 em juros", () => {
    const itens = [
      ...abril,
      lancado("2027-05", "lazer", 30_000),
      lancado("2027-05", "juros", 1800),
    ];
    const primeiro = pagar(itens, [], 15_000);
    const segundo = pagar(itens, primeiro.partes, 46_800);
    expect(somar(segundo.partes.map((p) => p.valor))).toBe(46_800);
    expect(segundo.depois.map((f) => f.aberto)).toEqual([0, 0]);
    expect(segundo.partes).toContainEqual(lancado("2027-05", "juros", 1800));
  });

  it("compra estornada depois de paga: a seguinte paga R$ 220 e mercado desconta R$ 80", () => {
    const itens = [
      lancado("2027-04", "alimentacao", 8000),
      lancado("2027-05", "alimentacao", -8000),
      lancado("2027-05", "educacao", 30_000),
    ];
    const primeiro = pagar(itens, [], 8000);
    const [, maio] = primeiro.depois;
    expect(maio).toMatchObject({ aberto: 22_000 });
    const segundo = pagar(itens, primeiro.partes, 22_000);
    expect(segundo.partes).toContainEqual(lancado("2027-05", "alimentacao", -8000));
    expect(somar(segundo.partes.map((p) => p.valor))).toBe(22_000);
    expect(segundo.depois.map((f) => f.aberto)).toEqual([0, 0]);
  });

  it("crédito maior que a fatura zera o que pagar e o resto passa para a próxima", () => {
    const faturas = calcularFaturas(
      [
        lancado("2027-05", "educacao", 5000),
        lancado("2027-05", "alimentacao", -8000),
        lancado("2027-06", "lazer", 10_000),
      ],
      [],
    );
    expect(faturas[0]).toMatchObject({ aberto: 0, credito: 3000 });
    expect(faturas[0]?.cobertas).toEqual([
      { categoria: "educacao", valor: 5000 },
      { categoria: "alimentacao", valor: -5000 },
    ]);
    expect(faturas[1]).toMatchObject({ aberto: 7000, credito: 0 });
  });

  it("o centavo que sobra vai para a maior e, no empate, para a primeira em ordem alfabética", () => {
    expect(
      ratear(10, [
        { categoria: "educacao", valor: 10 },
        { categoria: "alimentacao", valor: 10 },
        { categoria: "lazer", valor: 10 },
      ]),
    ).toEqual([
      { categoria: "alimentacao", valor: 4 },
      { categoria: "educacao", valor: 3 },
      { categoria: "lazer", valor: 3 },
    ]);
  });

  it("sorteado: as partes somam o pago, o aberto cai no mesmo tanto e o crédito não some", () => {
    const sortear = sorteio(19);
    for (let vez = 0; vez < 400; vez++) {
      const itens = Array.from({ length: 1 + sortear(8) }, () =>
        lancado(
          `2027-0${1 + sortear(4)}`,
          CATEGORIAS_DE_GASTO[sortear(CATEGORIAS_DE_GASTO.length)] ?? "outros",
          sortear(5) ? 1 + sortear(999_999_999) : -(1 + sortear(1_000_000)),
        ),
      );
      let partes: LancadoNaFatura[] = [];
      for (let pagamento = 0; pagamento < 4; pagamento++) {
        const antes = somar(calcularFaturas(itens, partes).map((f) => f.aberto));
        if (!antes) break;
        const valor = 1 + sortear(antes);
        const feito = pagar(itens, partes, valor);
        expect(somar(feito.partes.map((p) => p.valor))).toBe(valor);
        expect(somar(feito.depois.map((f) => f.aberto))).toBe(antes - valor);
        partes = [...partes, ...feito.partes];
      }
      for (const fatura of calcularFaturas(itens, partes)) {
        expect(somar(fatura.cobertas.map((c) => c.valor))).toBe(0);
      }
    }
  });

  it("não paga mais do que está em aberto", () => {
    expect(partesDoPagamento(calcularFaturas(abril, []), 30_001)).toBeNull();
  });
});

describe("a situação da fatura", () => {
  const datas = datasDaFatura("2027-04", cartao);
  const em = (dia: string, aberto: number, pago = 0) =>
    situacaoDaFatura({ aberto, pago }, datas, diaCivil(dia));

  it("aberta até o fechamento, fechada, vencida depois do vencimento", () => {
    expect([em("2027-03-24", 100), em("2027-03-25", 100), em("2027-04-06", 100)]).toEqual([
      "aberta",
      "fechada",
      "vencida",
    ]);
  });

  it("paga em parte não fecha, e zerada por crédito só conta paga no vencimento", () => {
    expect(em("2027-04-01", 50, 50)).toBe("parcial");
    expect([em("2027-04-04", 0), em("2027-04-05", 0)]).toEqual(["fechada", "paga"]);
  });
});
