/**
 * O navegador guarda só o identificador da tarefa em envio, sem dizer de quem é. Outra conta na
 * mesma aba pode reutilizá-lo: no banco ele vale por conta, e nada se mistura.
 */
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(async () => {
  await ambiente?.fechar();
});

const nova = (titulo: string) => ({
  changes: { title: { next: titulo }, description: { next: "" }, due_on: { next: null } },
});

it("o envio atrasado de A, depois do de B com o mesmo identificador, deixa dois registros", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  // O de A nasce primeiro e só chega depois: a sessão acabou no caminho, e B escreveu antes.
  const deA = a.envelope("criarTarefa", nova("Escrita por A"));
  const id = deA.entity_id as string;

  const primeiro = await b.comando("criarTarefa", { ...nova("Escrita por B"), entity_id: id });
  const atrasado = await a.enviar(deA);

  expect(primeiro.corpo).toMatchObject({ receipt: { result: "applied", entity_id: id } });
  expect(atrasado.corpo).toMatchObject({ receipt: { result: "applied", entity_id: id } });
  expect(
    await ambiente.comoAdmin("SELECT owner_id, title FROM tasks WHERE id = $1 ORDER BY title", [
      id,
    ]),
  ).toEqual([
    { owner_id: a.titular, title: "Escrita por A" },
    { owner_id: b.titular, title: "Escrita por B" },
  ]);
  for (const [pessoa, titulo] of [
    [a, "Escrita por A"],
    [b, "Escrita por B"],
  ] as const) {
    const lida = await pessoa.consulta("detalheDaTarefa", { id });
    expect(lida.corpo).toMatchObject({ data: { title: titulo } });
  }
});
