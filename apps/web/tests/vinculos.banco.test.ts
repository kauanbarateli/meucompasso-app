/** Notas e outros registros ligados ao projeto, pela API (MC08-03). */
import type { Id } from "@app/base/identificadores";
import { respostaDoRegistro, respostaDosItens, respostaDosRegistros } from "@app/projetos/contrato";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import type { ModuloNoServidor, RegistroVinculado } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

/** Um tipo que só existe neste teste: Projetos não muda para ele aparecer. */
const guardados = new Map<string, RegistroVinculado>();
const exemplo: ModuloNoServidor = {
  id: "exemplo",
  comandos: {},
  consultas: {},
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
  vinculaveis: [
    {
      tipo: "exemplo",
      titulo: "Exemplos",
      icone: "vinculo",
      listar: async () =>
        [...guardados].flatMap(([id, lido]) =>
          "titulo" in lido ? [{ id: id as Id, titulo: lido.titulo, situacao: lido.situacao }] : [],
        ),
      ler: async (_contexto, ids) =>
        new Map(
          ids.flatMap((id) => {
            const lido = guardados.get(id);
            return lido ? [[id, lido] as const] : [];
          }),
        ),
    },
  ],
};
const modulos: ModuloNoServidor[] = [
  ...MODULOS.map((modulo) =>
    modulo.id === "projetos" ? criarProjetosNoServidor({ modulos: () => modulos }) : modulo,
  ),
  exemplo,
];

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  guardados.clear();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function recibo(comando: string, dados: Record<string, unknown>) {
  return (await a.comando(comando, dados)).corpo.receipt;
}
async function aplicar(comando: string, dados: Record<string, unknown>, quem = a) {
  expect((await quem.comando(comando, dados)).corpo.receipt, comando).toMatchObject({
    result: "applied",
  });
}
async function criar(comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  await aplicar(comando, { entity_id: id, changes: novos(campos) });
  return id;
}
const projeto = () => criar("criarProjeto", { name: "Aurora" });
const nota = (title = "Apresentação da Aurora") =>
  criar("criarNota", { title, content: '{"version":1,"blocks":[]}', notebook_id: null });
const ligar = (projetoId: string, kind: string, target: string) =>
  criar("vincularRegistro", { project: projetoId, kind, target });

const itens = async (id: string) =>
  respostaDosItens.parse((await a.consulta("itensDoProjeto", { id })).corpo.data);
const grupo = async (id: string, tipo: string) =>
  (await itens(id))?.grupos.find((um) => um.tipo === tipo);
const doRegistro = async (tipo: string, alvo: string) =>
  respostaDoRegistro.parse((await a.consulta("projetosDoRegistro", { tipo, alvo })).corpo.data);
const desligar = (vinculo: string, versao = 1) =>
  aplicar("desvincularRegistro", { entity_id: vinculo, observed_version: versao, changes: {} });
const ativo = (titulo: string): RegistroVinculado => ({
  titulo,
  situacao: null,
  destino: "/exemplo",
});

describe("vínculos do projeto", () => {
  it("a nota aparece no projeto, e a nota mostra o projeto", async () => {
    const aurora = await projeto();
    const apresentacao = await nota();
    const vinculo = await ligar(aurora, "nota", apresentacao);

    expect(await grupo(aurora, "nota")).toMatchObject({
      titulo: "Notas",
      total: 1,
      itens: [
        {
          id: vinculo,
          titulo: "Apresentação da Aurora",
          destino: `/notas?nota=${apresentacao}`,
          indisponivel: null,
        },
      ],
    });
    expect((await doRegistro("nota", apresentacao))?.projetos).toMatchObject([
      { id: aurora, ligacao: { id: vinculo, version: 1 } },
    ]);
    const escolha = respostaDosRegistros.parse(
      (await a.consulta("registrosVinculaveis", { id: aurora, tipo: "nota" })).corpo.data,
    );
    expect(escolha?.registros).toMatchObject([{ id: apresentacao, ligado: true }]);
  });

  it("o mesmo vínculo criado duas vezes aparece uma vez", async () => {
    const aurora = await projeto();
    const apresentacao = await nota();
    await ligar(aurora, "nota", apresentacao);
    const repetido = await recibo("vincularRegistro", {
      entity_id: ambiente.novoId(),
      changes: novos({ project: aurora, kind: "nota", target: apresentacao }),
    });
    expect(repetido).toMatchObject({ result: "rejected", code: "ja_vinculado" });
    expect((await grupo(aurora, "nota"))?.total).toBe(1);
  });

  it("desvincular preserva o original, e desfazer traz o vínculo de volta", async () => {
    const aurora = await projeto();
    const apresentacao = await nota();
    const vinculo = await ligar(aurora, "nota", apresentacao);
    await desligar(vinculo);
    expect((await itens(aurora))?.grupos).toEqual([]);
    expect((await a.consulta("nota", { id: apresentacao })).corpo.data).toMatchObject({
      title: "Apresentação da Aurora",
    });
    await aplicar("refazerVinculo", {
      entity_id: vinculo,
      observed_version: 2,
      changes: { removed: { seen: true, next: false } },
    });
    expect((await grupo(aurora, "nota"))?.total).toBe(1);
  });

  it("a nota excluída aparece indisponível sem o título, e volta ao restaurar", async () => {
    const aurora = await projeto();
    const apresentacao = await nota();
    await ligar(aurora, "nota", apresentacao);
    await aplicar("excluirNota", { entity_id: apresentacao, observed_version: 1, changes: {} });

    const lido = await a.consulta("itensDoProjeto", { id: aurora });
    expect((await grupo(aurora, "nota"))?.itens).toMatchObject([
      { titulo: null, destino: null, indisponivel: "excluido" },
    ]);
    expect(JSON.stringify(lido.corpo)).not.toContain("Apresentação");

    await aplicar("restaurarNota", {
      entity_id: apresentacao,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect((await grupo(aurora, "nota"))?.itens).toMatchObject([
      { titulo: "Apresentação da Aurora", indisponivel: null },
    ]);
  });

  it("um tipo registrado no teste aparece sem mudar o projeto, e diz por que não abre", async () => {
    const aurora = await projeto();
    const alvo = ambiente.novoId();
    guardados.set(alvo, ativo("Item de exemplo"));
    const vinculo = await ligar(aurora, "exemplo", alvo);
    expect(await grupo(aurora, "exemplo")).toMatchObject({
      titulo: "Exemplos",
      itens: [{ titulo: "Item de exemplo" }],
    });

    guardados.set(alvo, { indisponivel: "sem_acesso" });
    const lido = await a.consulta("itensDoProjeto", { id: aurora });
    expect((await grupo(aurora, "exemplo"))?.itens).toMatchObject([
      { id: vinculo, titulo: null, destino: null, indisponivel: "sem_acesso" },
    ]);
    expect(JSON.stringify(lido.corpo)).not.toContain("Item de exemplo");
    await desligar(vinculo);
    expect((await itens(aurora))?.grupos).toEqual([]);
  });

  it("o vínculo não muda o progresso, e o projeto arquivado não recebe outro", async () => {
    const aurora = await projeto();
    await ligar(aurora, "nota", await nota());
    expect((await a.consulta("projetos")).corpo.data.projetos).toMatchObject([
      { progresso: { contam: 0, porcentagem: null } },
    ]);
    await aplicar("arquivarProjeto", {
      entity_id: aurora,
      observed_version: 1,
      changes: { archived: { seen: false, next: true } },
    });
    expect(
      await recibo("vincularRegistro", {
        entity_id: ambiente.novoId(),
        changes: novos({ project: aurora, kind: "nota", target: await nota("Outra") }),
      }),
    ).toMatchObject({ result: "rejected", code: "projeto_indisponivel" });
  });
});

it("materiais recentes só incluem vínculos acessíveis da própria conta", async () => {
  const outro = await ambiente.pessoa();
  const projetoA = await projeto();
  const projetoB = ambiente.novoId();
  await aplicar(
    "criarProjeto",
    { entity_id: projetoB, changes: novos({ name: "Projeto de B" }) },
    outro,
  );
  const notaA = await nota("Nota de A");
  await ligar(projetoA, "nota", notaA);
  const notaB = ambiente.novoId();
  await aplicar(
    "criarNota",
    {
      entity_id: notaB,
      changes: novos({
        title: "Nota de B",
        content: '{"version":1,"blocks":[]}',
        notebook_id: null,
      }),
    },
    outro,
  );
  await aplicar(
    "vincularRegistro",
    {
      entity_id: ambiente.novoId(),
      changes: novos({ project: projetoB, kind: "nota", target: notaB }),
    },
    outro,
  );
  const resultado = await a.consulta("materiaisRecentes");
  expect(resultado.corpo.data).toMatchObject({
    materiais: [{ titulo: "Nota de A", projeto: "Aurora", destino: `/notas?nota=${notaA}` }],
  });
  expect(JSON.stringify(resultado.corpo.data)).not.toContain("Nota de B");
});
