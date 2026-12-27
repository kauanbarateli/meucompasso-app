/** A cópia do Mac com cadernos e notas, e o diário do que a exclusão de um caderno move. */
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { notasNoServidor } from "@app/notas/servidor";
import { criarApi } from "@app/servidor/api";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { exigidos, textosAtuais } from "../../web/legal/textos.ts";

let ambiente: Ambiente;
let api: ReturnType<typeof criarApi>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor, notasNoServidor],
    conta: contaNoServidor,
    capacidadesDosAplicativos: [
      { nome: "tarefas.ler", texto: "Ver tarefas" },
      { nome: "notas.ler", texto: "Ler notas" },
    ],
  });
  api = criarApi({ ...ambiente.fontes, aceitesExigidos: exigidos() });
});
afterAll(() => ambiente?.fechar());

async function pessoaComAceite() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  return pessoa;
}

async function aplicar(
  pessoa: Pessoa,
  comando: string,
  entity_id: string,
  changes: Record<string, unknown>,
  observed_version: number | null = null,
) {
  const { corpo } = await pessoa.comando(comando, { entity_id, observed_version, changes });
  expect(corpo.receipt?.result).toBe("applied");
  return entity_id;
}

const caderno = (pessoa: Pessoa, name: string) =>
  aplicar(pessoa, "criarCaderno", ambiente.novoId(), { name: { next: name } });

const nota = (pessoa: Pessoa, notebook_id: string, content = documentoDoTexto("Texto sintético")) =>
  aplicar(pessoa, "criarNota", ambiente.novoId(), {
    title: { next: "Sintética" },
    content: { next: content },
    notebook_id: { next: notebook_id },
  });

const excluirCaderno = (pessoa: Pessoa, id: string, notes_to: string) =>
  aplicar(
    pessoa,
    "excluirCaderno",
    id,
    { deleted: { seen: false, next: true }, notes_to: { seen: null, next: notes_to } },
    1,
  );

async function receber(
  acesso: string,
  cursor: string | null,
  types: string[] = ["caderno", "nota"],
) {
  const request_id = ambiente.novoId();
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${acesso}` },
      body: JSON.stringify({
        contract: "sync/v1",
        request_id,
        cursor,
        types,
      }),
    }),
  );
  return await resposta.json();
}

it("traz cadernos e notas só da própria conta, e sem o documento que não cabe", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const deA = await caderno(a, "Só A");
  const curta = await nota(a, deA);
  const longa = await nota(a, deA, documentoDoTexto("a".repeat(190 * 1024)));
  await nota(b, await caderno(b, "Só B"));
  const { acesso } = await mac(ambiente).entrar(a);

  const carga = await receber(acesso, null);

  expect(carga.changes).toHaveLength(3);
  expect(carga.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "caderno", entity_id: deA }),
      expect.objectContaining({
        type: "nota",
        entity_id: curta,
        fields: expect.objectContaining({ notebook_id: deA, content: expect.any(String) }),
      }),
      expect.objectContaining({
        type: "nota",
        entity_id: longa,
        fields: expect.objectContaining({ title: "Sintética", content: null }),
      }),
    ]),
  );
});

it.each(["quick", "trash"])(
  "excluir o caderno mandando para %s chega à cópia, sem carregar tudo de novo",
  async (destino) => {
    const a = await pessoaComAceite();
    const id = await caderno(a, "Vai sair");
    const dentro = await nota(a, id);
    const { acesso } = await mac(ambiente).entrar(a);
    const carga = await receber(acesso, null);

    await excluirCaderno(a, id, destino);
    const depois = await receber(acesso, carga.cursor);

    expect(depois).toMatchObject({ status: "ok", snapshot: false });
    expect(depois.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "caderno", entity_id: id, operation: "delete" }),
        destino === "trash"
          ? expect.objectContaining({ type: "nota", entity_id: dentro, operation: "delete" })
          : expect.objectContaining({
              type: "nota",
              entity_id: dentro,
              operation: "upsert",
              fields: expect.objectContaining({ notebook_id: null }),
            }),
      ]),
    );
  },
);

it("a versão recusada chega à cópia, e a escolha feita em outro aparelho também", async () => {
  const a = await pessoaComAceite();
  const id = await nota(a, await caderno(a, "Duas"));
  const versao = await aplicar(a, "guardarVersaoDaNota", ambiente.novoId(), {
    note_id: { next: id },
    title: { next: "Sintética" },
    content: { next: documentoDoTexto("Do outro aparelho") },
  });
  const { acesso } = await mac(ambiente).entrar(a);
  const tipos = ["caderno", "nota", "versao_de_nota"];
  const carga = await receber(acesso, null, tipos);

  expect(carga.changes).toContainEqual(
    expect.objectContaining({
      type: "versao_de_nota",
      entity_id: versao,
      fields: expect.objectContaining({
        note_id: id,
        content: documentoDoTexto("Do outro aparelho"),
      }),
    }),
  );

  await aplicar(
    a,
    "escolherVersaoDaNota",
    versao,
    {
      escolha: { seen: null, next: "recusada" },
      nota_vista: { seen: null, next: 1 },
      nova_nota_id: { seen: null, next: null },
    },
    1,
  );
  const depois = await receber(acesso, carga.cursor, tipos);

  expect(depois).toMatchObject({ status: "ok", snapshot: false });
  expect(depois.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "versao_de_nota", entity_id: versao, operation: "delete" }),
      expect.objectContaining({
        type: "nota",
        entity_id: id,
        operation: "upsert",
        fields: expect.objectContaining({ content: documentoDoTexto("Do outro aparelho") }),
      }),
    ]),
  );
});
