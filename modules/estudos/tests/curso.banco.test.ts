import { contaNoServidor } from "@app/conta/servidor";
import { notasNoServidor } from "@app/notas/servidor";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { aulasPorProjeto, estudosNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  const modulos: ModuloNoServidor[] = [contaNoServidor, notasNoServidor, estudosNoServidor];
  modulos.push(criarProjetosNoServidor({ modulos: () => modulos, lerAulas: aulasPorProjeto }));
  ambiente = await abrirAmbiente({ modulos, conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

it("repetir a proposta aceita grava um curso e um caderno, isolados por conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const curso = ambiente.novoId();
  const caderno = ambiente.novoId();
  const estado = JSON.stringify({
    name: "Curso A",
    project_id: null,
    notebook_id: caderno,
    subjects: [],
  });
  const operacao = a.envelope("aceitarCurso", {
    entity_id: curso,
    changes: {
      state: { next: estado },
      notebook_name: { next: "Caderno A" },
    },
  });
  expect((await a.enviar(operacao)).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(operacao)).corpo.receipt.result).toBe("applied");
  expect((await a.consulta("cursos")).corpo.data.items).toHaveLength(1);
  expect((await a.consulta("cadernos")).corpo.data.items).toHaveLength(1);
  expect((await b.consulta("cursos")).corpo.data.items).toHaveLength(0);
  expect((await b.consulta("cadernos")).corpo.data.items).toHaveLength(0);
});

it("não grava o curso quando o caderno pedido já existe", async () => {
  const a = await ambiente.pessoa();
  const caderno = ambiente.novoId();
  const criado = await a.comando("criarCaderno", {
    entity_id: caderno,
    changes: { name: { next: "Existente" } },
  });
  expect(criado.corpo.receipt.result).toBe("applied");
  const curso = ambiente.novoId();
  const state = JSON.stringify({
    name: "Curso",
    project_id: null,
    notebook_id: caderno,
    subjects: [],
  });
  const resposta = await a.comando("aceitarCurso", {
    entity_id: curso,
    changes: { state: { next: state }, notebook_name: { next: "Outro" } },
  });
  expect(resposta.corpo.receipt.result).toBe("rejected");
  expect((await a.consulta("cursos")).corpo.data.items).toHaveLength(0);
  expect((await a.consulta("cadernos")).corpo.data.items).toHaveLength(1);
});

it("liga curso e caderno ao projeto ao aceitar a proposta", async () => {
  const pessoa = await ambiente.pessoa();
  const projeto = ambiente.novoId();
  expect(
    (
      await pessoa.comando("criarProjeto", {
        entity_id: projeto,
        changes: { name: { next: "Projeto sintético" } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const curso = ambiente.novoId();
  const caderno = ambiente.novoId();
  const state = JSON.stringify({
    name: "Curso sintético",
    project_id: projeto,
    notebook_id: caderno,
    subjects: [],
  });
  expect(
    (
      await pessoa.comando("aceitarCurso", {
        entity_id: curso,
        changes: { state: { next: state }, notebook_name: { next: "Caderno sintético" } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const itens = (await pessoa.consulta("itensDoProjeto", { id: projeto })).corpo.data;
  expect(itens.grupos).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        tipo: "curso",
        itens: expect.arrayContaining([expect.objectContaining({ alvo: curso })]),
      }),
      expect.objectContaining({
        tipo: "caderno",
        itens: expect.arrayContaining([expect.objectContaining({ alvo: caderno })]),
      }),
    ]),
  );
  expect(
    (await pessoa.consulta("detalheDoProjeto", { id: projeto })).corpo.data.projeto.progresso,
  ).toMatchObject({ base: "aulas", porcentagem: null });
});

it("um curso criado sem projeto pode ser ligado depois, sem criar outro curso", async () => {
  const pessoa = await ambiente.pessoa();
  const projeto = ambiente.novoId();
  await pessoa.comando("criarProjeto", {
    entity_id: projeto,
    changes: { name: { next: "Projeto sintético" } },
  });
  const curso = ambiente.novoId();
  const inicial = JSON.stringify({
    name: "Curso",
    project_id: null,
    notebook_id: null,
    subjects: [],
  });
  const ligado = JSON.stringify({
    name: "Curso",
    project_id: projeto,
    notebook_id: null,
    subjects: [],
  });
  expect(
    (
      await pessoa.comando("aceitarCurso", {
        entity_id: curso,
        changes: { state: { next: inicial }, notebook_name: { next: null } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    (
      await pessoa.comando("editarCurso", {
        entity_id: curso,
        observed_version: 1,
        changes: { state: { seen: inicial, next: ligado } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect((await pessoa.consulta("cursos")).corpo.data.items).toHaveLength(1);
  const itens = (await pessoa.consulta("itensDoProjeto", { id: projeto })).corpo.data;
  expect(itens.grupos).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        tipo: "curso",
        itens: expect.arrayContaining([expect.objectContaining({ alvo: curso })]),
      }),
    ]),
  );
});

it("lembra o último curso aberto por conta sem revelar a escolha à outra", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const curso = ambiente.novoId();
  const state = JSON.stringify({
    name: "Curso sintético",
    project_id: null,
    notebook_id: null,
    subjects: [],
  });
  await a.comando("aceitarCurso", {
    entity_id: curso,
    changes: { state: { next: state }, notebook_name: { next: null } },
  });
  const inicial = (await a.consulta("preferenciaDeEstudos")).corpo.data;
  const id = "01990000-0000-7000-8000-000000000004";
  expect(
    (
      await a.comando("selecionarCurso", {
        entity_id: id,
        observed_version: inicial.version,
        changes: { selected: { seen: null, next: curso } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect((await a.consulta("preferenciaDeEstudos")).corpo.data.selected).toBe(curso);
  expect((await b.consulta("preferenciaDeEstudos")).corpo.data.selected).toBeNull();
});
