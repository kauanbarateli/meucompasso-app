import { expect, it, vi } from "vitest";
import {
  type AmostraDeConsumo,
  alertarCotas,
  type ConfiguracaoDeCotas,
  relatorioDeConsumo,
} from "../consumo.ts";

const configuracao: ConfiguracaoDeCotas = {
  alertas_percentuais: [70, 85],
  cotas: [
    {
      id: "recurso_a",
      recurso: "Recurso sintético A",
      unidade: "unidades",
      limite: 1_000,
      periodo: "ciclo",
      fonte: "https://exemplo.invalid/a",
      consultado_em: "2026-12-27",
    },
    {
      id: "recurso_b",
      recurso: "Recurso sintético B",
      unidade: "unidades",
      limite: 1_000,
      periodo: "ciclo",
      fonte: "https://exemplo.invalid/b",
      consultado_em: "2026-12-27",
    },
  ],
};
const pessoas = Array.from({ length: 10 }, (_, indice) => ({
  referencia: `00000000-0000-7000-8000-${String(indice + 1).padStart(12, "0")}`,
  quantidade: 7,
}));
const medidaA = {
  recurso: "recurso_a",
  atual: 700,
  compartilhado: 0,
  por_pessoa: pessoas,
  natureza: "medido" as const,
};
const amostra: AmostraDeConsumo = {
  data: "2026-12-10",
  fim_do_ciclo: "2026-12-31",
  dias_observados: 7,
  pessoas_projetadas: 100,
  medidas: [
    medidaA,
    { recurso: "recurso_b", atual: 0, compartilhado: 0, por_pessoa: pessoas, natureza: "estimado" },
  ],
};

it("projeta dez pessoas observadas por uma semana para cem e encontra a primeira cota", () => {
  const relatorio = relatorioDeConsumo(configuracao, amostra);
  expect(relatorio.primeira_cota).toBe("recurso_a");
  expect(relatorio.recursos[0]).toMatchObject({
    atual: 700,
    percentual: 70,
    alertas: [70],
    media_por_pessoa_dia: 1,
    projecao_diaria: 100,
    projecao_natureza: "estimado",
    pessoas_que_cabem_no_periodo: 14,
    esgota_em: "2026-12-13",
    por_pessoa: pessoas,
  });
  expect(relatorio.recursos[1]).toMatchObject({ natureza: "estimado", esgota_em: "2026-12-20" });
});

it("aponta os dois limiares sem presumir consumo para cota não medida", () => {
  const relatorio = relatorioDeConsumo(configuracao, {
    ...amostra,
    medidas: [{ ...medidaA, atual: 850 }],
  });
  expect(relatorio.recursos[0]?.alertas).toEqual([70, 85]);
  expect(relatorio.recursos[1]).toMatchObject({
    natureza: "nao_medido",
    atual: null,
    percentual: null,
    projecao_diaria: null,
    pessoas_que_cabem_no_periodo: null,
    esgota_em: null,
    alertas: [],
  });
});

it("não inventa esgotamento depois do fechamento do ciclo", () => {
  const relatorio = relatorioDeConsumo(configuracao, {
    ...amostra,
    fim_do_ciclo: "2026-12-12",
  });
  expect(relatorio.primeira_cota).toBeNull();
});

it("recusa nome ou outro texto no lugar da referência opaca", () => {
  expect(() =>
    relatorioDeConsumo(configuracao, {
      ...amostra,
      medidas: [
        {
          recurso: "recurso_a",
          atual: 1,
          compartilhado: 0,
          natureza: "medido",
          por_pessoa: [{ referencia: "NOME-OU-ENDERECO", quantidade: 1 }],
        },
      ],
    }),
  ).toThrow("Medida de consumo inválida.");
});

it("recusa contagens duplicadas, negativas ou de recurso desconhecido", () => {
  const primeira = pessoas[0];
  if (!primeira) throw new Error("Falta a pessoa sintética.");
  for (const medida of [
    { ...medidaA, por_pessoa: [primeira, primeira] },
    { ...medidaA, atual: -1 },
    { ...medidaA, recurso: "nao_cadastrado" },
  ]) {
    expect(() => relatorioDeConsumo(configuracao, { ...amostra, medidas: [medida] })).toThrow(
      "Medida de consumo inválida.",
    );
  }
});

it("mostra imediatamente uma cota já esgotada mesmo sem amostra por pessoa", () => {
  const relatorio = relatorioDeConsumo(configuracao, {
    ...amostra,
    medidas: [
      {
        recurso: "recurso_a",
        atual: 1_000,
        compartilhado: null,
        por_pessoa: [],
        natureza: "medido",
      },
    ],
  });
  expect(relatorio.primeira_cota).toBe("recurso_a");
  expect(relatorio.recursos[0]?.esgota_em).toBe(amostra.data);
  expect(relatorio.cotas_sem_previsao).toEqual(["recurso_b"]);
});

it("entrega aviso de cota pelo caminho de diagnóstico sem expor pessoas", async () => {
  const enviar = vi.fn();
  const relatorio = relatorioDeConsumo(configuracao, amostra);
  expect(await alertarCotas(relatorio, "2026-12-10T12:00:00.000Z", enviar)).toEqual({ falhas: 0 });
  expect(enviar).toHaveBeenCalledTimes(1);
  expect(enviar).toHaveBeenCalledWith({
    codigo: "cota_proxima",
    contagem: 1,
    horario: "2026-12-10T12:00:00.000Z",
    recurso: "recurso_a",
    limiar: 70,
    roteiro: "docs/operacao/incidentes.md#cota-esgotada",
  });
  expect(JSON.stringify(enviar.mock.calls)).not.toContain(pessoas[0]?.referencia);
});

it("inclui a estimativa de horas e ordena quem mais acordou sem conectar ao banco", () => {
  const relatorio = relatorioDeConsumo(configuracao, {
    ...amostra,
    atividade: {
      natureza: "estimado",
      inicio: 0,
      fim: 3_600_000,
      acordado_ms: 1_800_000,
      despertares_compartilhados: 3,
      por_pessoa: [
        { referencia: pessoas[0]?.referencia ?? "", visitas: 1, consultas: 2, despertares: 1 },
        { referencia: pessoas[1]?.referencia ?? "", visitas: 2, consultas: 3, despertares: 2 },
      ],
    },
  });
  expect(relatorio.banco_acordado).toMatchObject({
    natureza: "estimado",
    horas: 0.5,
    despertares_compartilhados: 3,
    por_pessoa: [
      { referencia: pessoas[1]?.referencia, despertares: 2 },
      { referencia: pessoas[0]?.referencia, despertares: 1 },
    ],
  });
  expect(relatorio.comparacao_completa).toBe(true);
});

it("lê os totais em uma única consulta e os incorpora sem inventar uso compartilhado", async () => {
  const { lerTotaisDaVisita, acrescentarTotaisDaVisita } = await import("../consumo.ts");
  const banco = {
    query: vi.fn(async (_texto: string, _valores: string[]) => ({
      rows: [
        { referencia: pessoas[0]?.referencia ?? "", consultas: "5", comandos: "2" },
        { referencia: pessoas[1]?.referencia ?? "", consultas: "3", comandos: "1" },
      ],
    })),
  };
  const totais = await lerTotaisDaVisita(banco, amostra);
  expect(banco.query).toHaveBeenCalledTimes(1);
  expect(banco.query.mock.calls[0]?.[1]).toEqual(["2026-12-04", "2026-12-10"]);
  expect(totais).toEqual([
    { referencia: pessoas[0]?.referencia, consultas: 5, comandos: 2 },
    { referencia: pessoas[1]?.referencia, consultas: 3, comandos: 1 },
  ]);
  const combinada = acrescentarTotaisDaVisita(amostra, totais);
  expect(combinada.medidas.at(-1)).toMatchObject({
    recurso: "vercel_chamadas_funcoes",
    atual: null,
    compartilhado: null,
    natureza: "estimado",
    por_pessoa: [
      { referencia: pessoas[0]?.referencia, quantidade: 7 },
      { referencia: pessoas[1]?.referencia, quantidade: 4 },
    ],
  });
});
