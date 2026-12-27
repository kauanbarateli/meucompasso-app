import type { Id } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type ColunaDoQuadro, ordenarColunaDoQuadro, type Tarefa } from "../dominio.ts";
import { tarefasNoServidor } from "../servidor.ts";
import { abrirTarefas, criar } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const mover = (p: Pessoa, id: string, coluna: ColunaDoQuadro, antesDe: string | null = null) =>
  p.comando("moverTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: coluna, before_id: antesDe },
      },
    },
  });

async function lerLista(p: Pessoa): Promise<Tarefa[]> {
  const resposta = await p.consulta("listaDeTarefas");
  expect(resposta.status).toBe(200);
  return resposta.corpo.data.tarefas;
}

it("ordena dois cartões movidos simultaneamente da mesma conta", async () => {
  const ancora = await criar(ambiente, pessoa, { title: "Âncora" });
  const uma = await criar(ambiente, pessoa, { title: "Primeira candidata" });
  const outra = await criar(ambiente, pessoa, { title: "Outra candidata" });
  const execucoes = await Promise.all([
    mover(pessoa, uma, "open", ancora),
    mover(pessoa, outra, "open", ancora),
  ]);

  expect(execucoes.map(({ corpo }) => corpo.receipt.result)).toEqual(["applied", "applied"]);
  const emOrdem = execucoes
    .map(({ corpo }) => corpo.receipt)
    .sort((a, b) => a.change_number - b.change_number)
    .map(({ entity_id }) => entity_id);
  const lerQuadro = async () =>
    ordenarColunaDoQuadro(await lerLista(pessoa), "open").map(({ id }) => id);
  expect(await Promise.all([lerQuadro(), lerQuadro()])).toEqual([
    [...emOrdem, ancora],
    [...emOrdem, ancora],
  ]);
});

it("confirma o último de dois movimentos simultâneos do mesmo cartão e atualiza o dia", async () => {
  const id = await criar(ambiente, pessoa, { due_on: "2026-03-16", due_time: "10:30" });
  const respostas = await Promise.all([
    mover(pessoa, id, "in_progress"),
    mover(pessoa, id, "done"),
  ]);
  const recibos = respostas.map(({ corpo }) => corpo.receipt);
  expect(recibos.map(({ result }) => result)).toEqual(["applied", "applied"]);
  const destino = recibos[0].change_number < recibos[1].change_number ? "done" : "in_progress";
  expect(await lerLista(pessoa)).toMatchObject([
    { id, status: destino, due_on: "2026-03-16", due_time: "10:30", version: 3 },
  ]);
  const hoje = (await pessoa.consulta("tarefasDeHoje")).corpo.data;
  expect(hoje).toMatchObject({
    tarefas: [{ id, status: destino, version: 3 }],
    abertas: destino === "done" ? 0 : 1,
    concluidas: destino === "done" ? 1 : 0,
  });
});

it("mantém a preferência até a exclusão definitiva e exporta a ordem como número", async () => {
  const antiga = await criar(ambiente, pessoa, {});
  const movida = await criar(ambiente, pessoa, {});
  expect((await mover(pessoa, movida, "open", antiga)).corpo.receipt.result).toBe("applied");

  const executar = <T>(
    acao: (contexto: Parameters<typeof tarefasNoServidor.dadosDaConta.exportar>[0]) => Promise<T>,
  ) =>
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      acao({
        banco,
        titular: pessoa.titular,
        agora: ambiente.relogio.agora(),
        fuso: fuso("UTC"),
      }),
    );
  const exportado = await executar(tarefasNoServidor.dadosDaConta.exportar);
  expect(exportado).toMatchObject({ posicoes: [{ task_id: movida, order: 1 }] });
  expect(JSON.stringify(exportado)).not.toContain('"position"');

  const posicoes = () =>
    ambiente.comoAdmin<{ task_id: Id }>(
      "SELECT task_id FROM public.task_positions WHERE owner_id = $1",
      [pessoa.titular],
    );
  const apagada = await pessoa.comando("excluirTarefa", { entity_id: movida, observed_version: 2 });
  expect(apagada.corpo.receipt.result).toBe("applied");
  expect(await posicoes()).toEqual([{ task_id: movida }]);

  const limpeza = tarefasNoServidor.excluidos;
  if (!limpeza) throw new Error("Falta a limpeza de tarefas excluídas.");
  await executar((contexto) => limpeza.apagarAnteriores(contexto, contexto.agora));
  expect(await posicoes()).toEqual([{ task_id: movida }]);

  await executar((contexto) => {
    const depoisDaExclusao = instante(new Date(Date.parse(contexto.agora) + 1).toISOString());
    return limpeza.apagarAnteriores(contexto, depoisDaExclusao);
  });
  expect(await posicoes()).toEqual([]);
  const parteDeTarefas = tarefasNoServidor.dadosDaConta.partesAdicionais?.find(
    ({ tipo }) => tipo === "tarefas",
  );
  if (!parteDeTarefas) throw new Error("Falta a parte paginada de tarefas.");
  const depoisDaLimpeza = await executar((contexto) => parteDeTarefas.ler(contexto, null, 100));
  expect(depoisDaLimpeza.linhas).toMatchObject([{ id: antiga }]);

  expect((await mover(pessoa, antiga, "open")).corpo.receipt.result).toBe("applied");
  expect(await posicoes()).toEqual([{ task_id: antiga }]);
  await executar(tarefasNoServidor.dadosDaConta.excluir);
  expect(await posicoes()).toEqual([]);
});
