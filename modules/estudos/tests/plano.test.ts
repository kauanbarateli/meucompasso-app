/** As regras do plano em volta da distribuição. Só dados sintéticos. */
import { diaCivil } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { distribuir, FAIXA_PADRAO, type PedidoDePlano } from "../lib/distribuicao.ts";
import {
  conteudoDoPlano,
  fraseDoQueFalta,
  mudancasDaPrevia,
  previaAindaVale,
  replanejar,
  type SessaoDoPlano,
  sessoesNaExclusaoDoCurso,
  sessoesQueSaemComOPlano,
  tituloDaSessao,
  trocasDoReplanejamento,
} from "../lib/plano.ts";

const d = diaCivil;
const momento = { hoje: d("2026-03-18"), agora: 12 * 60 };
const sessao = (
  id: string,
  data: string,
  mudancas: Partial<SessaoDoPlano> = {},
): SessaoDoPlano => ({
  id,
  data: d(data),
  inicio: 8 * 60,
  minutos: 30,
  tipo: "aula",
  aulaId: id,
  fixada: false,
  ...mudancas,
});
const ids = (sessoes: readonly SessaoDoPlano[]) => sessoes.map(({ id }) => id);

it("entram as aulas não concluídas que a pessoa não tirou, na ordem", () => {
  const aulas = ["a", "b", "c", "d"].map((id) => ({
    id,
    name: id,
    minutes: 20,
    completed: id === "a",
  }));
  expect(conteudoDoPlano(aulas, new Set(["c"]))).toEqual([
    { id: "b", minutos: 20 },
    { id: "d", minutos: 20 },
  ]);
});

describe("replanejar", () => {
  const sessoes = [
    sessao("perdida", "2026-03-17"),
    sessao("de-hoje-cedo", "2026-03-18"),
    sessao("fixada-que-passou", "2026-03-17", { fixada: true }),
    sessao("de-hoje-a-tarde", "2026-03-18", { inicio: 14 * 60 }),
    sessao("fixada", "2026-03-19", { fixada: true }),
    sessao("solta", "2026-03-20"),
  ];

  it("fica o fixado por vir, sai o resto por vir, e o que passou não é tocado", () => {
    const { mantidas, retiradas } = replanejar(sessoes, momento, true);
    expect(ids(mantidas)).toEqual(["fixada"]);
    expect(ids(retiradas)).toEqual(["de-hoje-a-tarde", "solta"]);
  });

  it("excluir o curso tira o futuro solto e deixa o fixado e o passado", () => {
    const { saem, ficam } = sessoesNaExclusaoDoCurso(sessoes, momento);
    expect(ids(saem)).toEqual(["de-hoje-a-tarde", "solta"]);
    expect(ids(ficam)).toEqual(["fixada"]);
  });

  it("o que já passou hoje pesa no dia, sem contar como estudado", () => {
    expect(replanejar(sessoes, momento, true).usadoHoje).toBe(30);
    const resultado = distribuir({
      aulas: [{ id: "a", minutos: 30 }],
      prova: d("2026-03-21"),
      ...momento,
      minutosPorDia: 30,
      dias: [0, 1, 2, 3, 4, 5, 6],
      faixa: FAIXA_PADRAO,
      ocupados: [],
      mantidas: [],
      usadoHoje: 30,
    });
    if (resultado.situacao !== "calculada") throw new Error("Não calculou.");
    expect(resultado.sessoes.map(({ data }) => data)).not.toContain("2026-03-18");
  });

  it("a revisão do fim que passou só conta quando não resta aula", () => {
    const revisao = sessao("revisao", "2026-03-17", { tipo: "revisao_fim", aulaId: null });
    expect(ids(replanejar([revisao], momento, true).mantidas)).toEqual([]);
    expect(ids(replanejar([revisao], momento, false).mantidas)).toEqual(["revisao"]);
  });

  it("remover o plano tira o que está por vir e não foi concluído", () => {
    const saem = sessoesQueSaemComOPlano(sessoes, momento, new Set(["solta"]));
    expect(ids(saem)).toEqual(["de-hoje-a-tarde", "fixada"]);
  });
});

describe("a prévia contra a agenda de agora", () => {
  const pedido: PedidoDePlano = {
    aulas: [
      { id: "a", minutos: 30 },
      { id: "b", minutos: 30 },
    ],
    prova: d("2026-03-21"),
    hoje: d("2026-03-16"),
    agora: 7 * 60,
    minutosPorDia: 30,
    dias: [1, 2, 3, 4, 5],
    faixa: FAIXA_PADRAO,
    ocupados: [],
    mantidas: [],
  };
  const previa = () => {
    const resultado = distribuir(pedido);
    if (resultado.situacao !== "calculada") throw new Error("Não calculou.");
    return resultado.sessoes;
  };

  it("continua valendo com o relógio um pouco adiante", () => {
    expect(previaAindaVale({ ...pedido, agora: 7 * 60 + 40 }, previa())).toBe(true);
  });

  it("deixa de valer com compromisso novo por cima, hora passada ou dia cheio", () => {
    const ocupado = { data: d("2026-03-17"), inicio: 8 * 60 + 15, fim: 9 * 60 };
    expect(previaAindaVale({ ...pedido, ocupados: [ocupado] }, previa())).toBe(false);
    expect(previaAindaVale({ ...pedido, agora: 9 * 60 }, previa())).toBe(false);
    expect(previaAindaVale({ ...pedido, minutosPorDia: 20 }, previa())).toBe(false);
  });

  it("recusa duas sessões no mesmo horário", () => {
    const [primeira] = previa();
    if (!primeira) throw new Error("Sem sessão.");
    expect(previaAindaVale({ ...pedido, minutosPorDia: 60 }, [primeira, primeira])).toBe(false);
  });

  it("diz o que saiu e o que entrou", () => {
    const antes = previa();
    const depois = antes.map((s, i) => (i === 0 ? { ...s, inicio: 9 * 60 } : s));
    const { sairam, entraram } = mudancasDaPrevia(antes, depois);
    expect(sairam.map(({ inicio }) => inicio)).toEqual([8 * 60]);
    expect(entraram.map(({ inicio }) => inicio)).toEqual([9 * 60]);
  });
});

it("dá nome à sessão e diz quanto falta", () => {
  const base = { data: d("2026-03-16"), inicio: 480, minutos: 30, parte: 1, partes: 2 };
  const nomes = new Map([["a", "Cores e contraste"]]);
  expect(tituloDaSessao({ ...base, tipo: "aula", aulaId: "a" }, "Design", nomes)).toBe(
    "Cores e contraste (parte 1 de 2)",
  );
  expect(
    tituloDaSessao({ ...base, partes: 1, tipo: "revisao_fim", aulaId: null }, "Design", nomes),
  ).toBe("Revisão — Design");
  expect(fraseDoQueFalta(200)).toBe("Faltam 200 minutos para tudo caber até a prova.");
  expect(fraseDoQueFalta(1)).toBe("Falta 1 minuto para tudo caber até a prova.");
});

it("a prévia do replanejar mostra a sessão movida à mão com o horário antigo e o novo", () => {
  // O plano deu quinta às 8h; a pessoa moveu para sexta, sem fixar.
  const movida = sessao("a", "2026-03-20", { inicio: 15 * 60 });
  const parada = sessao("b", "2026-03-19");
  const dadas = new Map([
    ["a", { data: d("2026-03-19"), inicio: 8 * 60, minutos: 30 }],
    ["b", { data: d("2026-03-19"), inicio: 8 * 60, minutos: 30 }],
  ]);
  const nova = sessao("a", "2026-03-18", { inicio: 14 * 60 });
  const { trocas, acrescentadas } = trocasDoReplanejamento([movida, parada], [nova, parada], dadas);
  expect(trocas).toEqual([{ antes: movida, depois: nova, movida: true }]);
  expect(acrescentadas).toEqual([]);
});

it("diz o que sai sem destino e o que entra a mais", () => {
  const velha = sessao("a", "2026-03-19");
  const nova = sessao("c", "2026-03-20");
  expect(trocasDoReplanejamento([velha], [nova], new Map())).toEqual({
    trocas: [{ antes: velha, depois: null, movida: false }],
    acrescentadas: [nova],
  });
});

it("o replanejamento devolve apenas o tempo que falta após o estudo registrado", () => {
  const aula = { id: "a", name: "Aula", minutes: 30, completed: false };
  expect(conteudoDoPlano([aula], new Set(), new Map([["a", 12]]))).toEqual([
    { id: "a", minutos: 18 },
  ]);
  expect(conteudoDoPlano([aula], new Set(), new Map([["a", 30]]))).toEqual([]);
});
