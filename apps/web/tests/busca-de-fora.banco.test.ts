/** A tarefa que vem de outro serviço, como a do ClickUp, é achada sem passar pelo índice (MC23-01). */
import { identificador } from "@app/base/identificadores";
import { respostaDaBusca, respostaDosRecentes } from "@app/busca/contrato";
import { criarBuscaNoServidor } from "@app/busca/servidor";
import { criarTarefasNoServidor, type OrigemDeTarefas } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";

const DE_FORA = identificador("01990000-0000-7000-8000-000000000009");
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
/** Desligada, a origem não mostra nada, como numa conexão retirada. */
let ligada = true;

const origem: OrigemDeTarefas = {
  id: "servico",
  nome: "Serviço de fora",
  async listar(conta) {
    if (!ligada || !conta.doAplicativo || conta.titular !== a.titular) return [];
    return [
      {
        tarefa: {
          id: DE_FORA,
          version: 1,
          title: "Revisão do orçamento",
          description: "Planilha trazida",
          due_on: null,
          status: "open",
        },
        situacaoOriginal: "aberta",
      },
    ];
  },
};
const comOrigem = comConfigurados(MODULOS, [criarTarefasNoServidor([origem])]);
const modulos = comConfigurados(comOrigem, [
  criarBuscaNoServidor({
    modulos: comOrigem.filter(({ id }) => id !== "busca"),
    ids: { novo: () => ambiente.novoId() },
  }),
]);

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

async function buscar(termo: string, quem: Pessoa) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
      method: "POST",
      headers: { ...quem.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ termo }),
    }),
  );
  return respostaDaBusca.parse((await resposta.json()).data).grupos;
}
const recentes = async () =>
  respostaDosRecentes.parse((await a.consulta("buscasRecentes")).corpo.data).itens;

it("acha, abre e lembra, só para quem a vê, e esquece quando a origem deixa de mostrar", async () => {
  expect(await buscar("orcamento", a)).toMatchObject([
    { nome: "Tarefas", itens: [{ id: DE_FORA, origem: "Serviço de fora" }] },
  ]);
  expect(await buscar("orcamento", b)).toEqual([]);
  expect(
    (
      await a.comando("registrarAbertura", {
        entity_id: ambiente.novoId(),
        changes: { record_type: { next: "tarefa" }, record_id: { next: DE_FORA } },
      })
    ).corpo.receipt,
  ).toMatchObject({ result: "applied" });
  expect(await recentes()).toMatchObject([{ id: DE_FORA, titulo: "Revisão do orçamento" }]);
  expect(await ambiente.comoAdmin("SELECT 1 FROM search_entries")).toEqual([]);

  ligada = false;
  expect(await buscar("orcamento", a)).toEqual([]);
  expect(await recentes()).toEqual([]);
});
