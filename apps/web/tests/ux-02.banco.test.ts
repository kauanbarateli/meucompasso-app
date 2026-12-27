import { documentoDoTexto } from "@app/notas/dominio";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

it("desarquiva projeto sem desfazer um nome alterado depois", async () => {
  const id = ambiente.novoId();
  const criar = await pessoa.comando("criarProjeto", {
    entity_id: id,
    changes: { name: { next: "Projeto sintético" } },
  });
  expect(criar.corpo.receipt.result).toBe("applied");
  const arquivar = await pessoa.comando("arquivarProjeto", {
    entity_id: id,
    observed_version: 1,
    changes: { archived: { seen: false, next: true } },
  });
  expect(arquivar.corpo.receipt.result).toBe("applied");
  const renomear = await pessoa.comando("editarProjeto", {
    entity_id: id,
    observed_version: 2,
    changes: { name: { seen: "Projeto sintético", next: "Nome alterado" } },
  });
  expect(renomear.corpo.receipt.result).toBe("applied");
  const inverso = await pessoa.comando("desarquivarProjeto", {
    entity_id: id,
    observed_version: 2,
    changes: { archived: { seen: true, next: false } },
  });
  expect(inverso.corpo.receipt.result).toBe("applied");
  const lido = (await pessoa.consulta("detalheDoProjeto", { id })).corpo.data;
  expect(lido.projeto).toMatchObject({ nome: "Nome alterado", arquivado: false });
});

it("organização de nota recusa versão antiga e preserva o texto novo", async () => {
  const id = ambiente.novoId();
  const conteudo = documentoDoTexto("Texto sintético");
  const criado = await pessoa.comando("criarNota", {
    entity_id: id,
    changes: {
      title: { next: "Nota sintética" },
      content: { next: conteudo },
      notebook_id: { next: null },
    },
  });
  expect(criado.corpo.receipt.result).toBe("applied");
  const arquivada = await pessoa.comando("organizarNota", {
    entity_id: id,
    observed_version: 1,
    changes: { archived: { seen: false, next: true } },
  });
  expect(arquivada.corpo.receipt.result).toBe("applied");
  const editada = await pessoa.comando("salvarNota", {
    entity_id: id,
    observed_version: 2,
    changes: { title: { seen: "Nota sintética", next: "Nota alterada" } },
  });
  expect(editada.corpo.receipt.result).toBe("applied");
  const inverso = await pessoa.comando("organizarNota", {
    entity_id: id,
    observed_version: 2,
    changes: { archived: { seen: true, next: false } },
  });
  expect(inverso.corpo.receipt.result).toBe("conflict");
  expect((await pessoa.consulta("nota", { id })).corpo.data).toMatchObject({
    title: "Nota alterada",
    archived: true,
  });
});
