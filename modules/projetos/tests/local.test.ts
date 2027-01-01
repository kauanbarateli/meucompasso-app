/** Sem rede, o que a cópia não traz aparece sem nome, e o que este app não conhece não quebra. */
import { fuso, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import { expect, it } from "vitest";
import {
  respostaDoProjeto,
  respostaDosItens,
  respostaDosMateriaisRecentes,
  respostaDosProjetos,
  respostaDosRegistros,
} from "../contrato.ts";
import {
  detalheDoProjeto,
  itensDoProjeto,
  leituraDosProjetosDoMotor,
  materiaisRecentesNoAparelho,
  projetos,
  type RegistroNoAparelho,
  registrosVinculaveis,
} from "../local.ts";

const id = (fim: number) => `01990000-0000-7000-8000-${String(fim).padStart(12, "0")}`;
const PROJETO = id(1);

const registro = (type: string, entity_id: string, fields: Record<string, string | boolean>) => ({
  type,
  entity_id,
  version: 1,
  fields,
  epoca: null,
  apos: null,
  situacao: "em_dia" as const,
});
const vinculo = (fim: number, kind: string) =>
  registro("vinculo_de_projeto", id(fim), {
    project: PROJETO,
    kind,
    target: id(fim + 100),
    created_at: `2026-03-16T14:00:0${fim % 10}.000000Z`,
  });

const visao: Visao = {
  registros: [
    registro("projeto", PROJETO, {
      name: "Aurora",
      archived: false,
      created_at: "2026-03-16T14:00:00.000000Z",
    }),
    vinculo(2, "livro"),
    vinculo(3, "tipo_futuro"),
    registro("tipo_que_o_mac_nao_conhece", id(4), {}),
  ],
  pendencias: [],
};

const REGISTRO: RegistroNoAparelho = [{ tipo: "livro", titulo: "Livros", icone: "biblioteca" }];

it("a cena na cópia local aparece na lista e dentro do projeto sem exigir foto", async () => {
  const agora = instante("2026-03-16T14:00:00.000Z");
  const quando = { agora, fuso: fuso("America/Sao_Paulo") };
  const leitura = await leituraDosProjetosDoMotor({
    ...visao,
    registros: [
      registro("projeto", PROJETO, {
        name: "Marés",
        archived: false,
        created_at: agora,
        cover_scene: "baloes",
      }),
    ],
  });
  const lista = respostaDosProjetos.parse(await projetos(leitura, quando));
  const detalhe = respostaDoProjeto.parse(await detalheDoProjeto(leitura, { id: PROJETO }, quando));
  expect(lista.projetos[0]).toMatchObject({ cena: "baloes", capa_id: null });
  expect(detalhe?.projeto).toMatchObject({ cena: "baloes", capa_id: null });
});

it("o item de um tipo sem leitura no Mac aparece sem título e pede internet", async () => {
  const leitura = await leituraDosProjetosDoMotor(visao);
  const lidos = respostaDosItens.parse(await itensDoProjeto(leitura, { id: PROJETO }, REGISTRO));

  expect(lidos?.grupos.map(({ tipo, titulo }) => [tipo, titulo])).toEqual([
    ["livro", "Livros"],
    ["tipo_futuro", "Outros itens"],
  ]);
  for (const item of lidos?.grupos.flatMap(({ itens }) => itens) ?? []) {
    expect(item).toMatchObject({ titulo: null, destino: null, indisponivel: "sem_internet" });
  }
});

it("o resumo de materiais da cópia local segue o contrato, inclusive sem itens legíveis", async () => {
  const leitura = await leituraDosProjetosDoMotor(visao);
  const resumo = async (registro: RegistroNoAparelho) =>
    respostaDosMateriaisRecentes.parse(await materiaisRecentesNoAparelho(leitura, registro));
  expect(await resumo(REGISTRO)).toEqual({ materiais: [] });
  const destino = "/biblioteca";
  const comLivro = await resumo([
    {
      tipo: "livro",
      titulo: "Livros",
      icone: "biblioteca",
      ler: () => new Map([[id(102), { titulo: "Marés", situacao: null, destino }]]),
    },
  ]);
  expect(comLivro.materiais).toEqual([
    {
      id: id(2),
      projeto: "Aurora",
      titulo: "Marés",
      origem: "Livros",
      icone: "biblioteca",
      destino,
    },
  ]);
});

it("sem rede, só se escolhe o que a cópia traz", async () => {
  const leitura = await leituraDosProjetosDoMotor(visao);

  expect(
    respostaDosRegistros.parse(await registrosVinculaveis(leitura, { id: PROJETO }, REGISTRO)),
  ).toEqual({ tipos: [], tipo: null, registros: [] });
});
