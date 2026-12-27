import { expect, it, vi } from "vitest";
import {
  conferirRotulos,
  conferirRotulosDeCapacidade,
  fontesDaExportacao,
  lerPaginasDaParte,
} from "../exportacao-dados.ts";
import {
  type Contexto,
  definirServidor,
  type LeituraDaCopia,
  type ParteDosDadosDaConta,
} from "../modulo.ts";

const anotacoes = definirServidor({
  id: "anotacoes",
  comandos: {},
  consultas: {},
  inventario: [
    {
      tabela: "public.export_test_notes",
      colunas: { label: "texto" },
      guarda: "Anotações sintéticas",
      para: "Provar a exportação",
      prazo: "Durante a prova",
      recebe: [],
    },
  ],
  dadosDaConta: {
    leitura: {
      notas: { titulo: "Notas", arquivo: "notas", campos: { id: { rotulo: "Identificador" } } },
    },
    async exportar() {
      return { notas: [{ id: "primeira" }] };
    },
    async excluirDoTitular() {},
  },
});

it("acusa o módulo registrado que guarda dados mas perdeu a exportação", () => {
  const modulo = { ...anotacoes, dadosDaConta: { ...anotacoes.dadosDaConta } };
  Reflect.deleteProperty(modulo.dadosDaConta, "exportar");
  expect(() => fontesDaExportacao([modulo])).toThrow("anotacoes");
});

it("impede que um módulo só no aplicativo coloque arquivos na guarda da exportação", () => {
  const restrito = definirServidor({
    ...anotacoes,
    dadosDaConta: {
      soNoAplicativo: true,
      motivoDaExclusao: "Exige acesso próprio.",
      excluirDoTitular: async () => {},
    },
    finalidadesDeArquivo: { imagem: { tamanhoMaximo: 1000, tipos: ["image/png"], imagem: true } },
  });
  expect(() => fontesDaExportacao([restrito])).toThrow("finalidade de arquivo na guarda comum");
});

it("reconhece tanto a exportação existente quanto a paginada", () => {
  const tarefas = {
    ...anotacoes,
    id: "tarefas",
    dadosDaConta: {
      ...anotacoes.dadosDaConta,
      partes: [
        {
          tipo: "abertas",
          leitura: { titulo: "Tarefas abertas", arquivo: "tarefas-abertas", campos: {} },
          contar: async () => 0,
          ler: async () => ({ linhas: [], depois: null }),
        },
      ],
    },
  };

  expect(fontesDaExportacao([anotacoes, tarefas])).toMatchObject([
    { modulo: "anotacoes", modo: "legado" },
    { modulo: "tarefas", modo: "paginado", parte: { tipo: "abertas" } },
  ]);
});

it("recusa o tipo de registro quando a contagem independente excede o que veio", async () => {
  const parte: ParteDosDadosDaConta = {
    tipo: "notas",
    contar: async () => 2,
    ler: async () => ({ linhas: [{ id: "primeira" }], depois: null }),
  };
  const escrever = vi.fn();
  await expect(lerPaginasDaParte(parte, {} as Contexto, 5, escrever)).rejects.toThrow(
    "Contagem divergente",
  );
});

it("cobra os códigos de um campo que declara valores para leitura", () => {
  const leitura = {
    titulo: "Notas",
    arquivo: "notas",
    campos: { status: { rotulo: "Situação", valores: { open: "Aberta" } } },
  };
  expect(() => conferirRotulos(leitura as unknown as LeituraDaCopia)).toThrow(/status/);
});

it("cobra o rótulo da permissão declarada mesmo no módulo sem tabela", () => {
  const modulo = {
    ...anotacoes,
    inventario: [],
    comandos: { mudar: { capacidade: "notas.alterar" } },
  } as unknown as typeof anotacoes;
  expect(() => conferirRotulosDeCapacidade([modulo])).toThrow("notas.alterar");
});
