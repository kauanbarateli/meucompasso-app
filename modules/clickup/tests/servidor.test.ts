import {
  criarClickUpSimulado,
  type TarefaSimuladaClickUp,
} from "@app/conectores/clickup/simulador";
import { expect, it } from "vitest";
import { concluirCarga, type EstadoDaCarga, iniciarCarga, receberPagina } from "../dominio.ts";
import { avancarCargaClickUp } from "../servidor.ts";

function bancada(quantidade: number) {
  const simulado = criarClickUpSimulado();
  const tasks: TarefaSimuladaClickUp[] = Array.from({ length: quantidade }, (_, i) => ({
    id: `t${i}`,
    name: `Tarefa ${i}`,
    space: { id: "espaco" },
    list: { id: "lista" },
    status: { status: "Aberta", type: "open" },
    assignees: [{ id: "minha" }],
  }));
  simulado.registrar("acesso-sintetico", {
    workspace: "workspace",
    spaces: [],
    folders: {},
    lists: {},
    tasks,
  });
  let estado: EstadoDaCarga = iniciarCarga({ tarefas: [], cargas: [] }, "conexao", "workspace", [
    "lista",
  ]);
  let geracao = 1;
  let autorizada = true;
  const avancar = () =>
    avancarCargaClickUp({
      pedido: {
        workspace: "workspace",
        responsavel: "minha",
        pagina: estado.cargas[0]?.proxima ?? 0,
        fechadasDesde: "2026-02-14T00:00:00Z",
        geracao: 1,
      },
      sinal: new AbortController().signal,
      transportar: simulado.transportar,
      comAcesso: async (usar) => {
        if (!autorizada) return false;
        await usar("acesso-sintetico", 1);
        return true;
      },
      gravarPagina: async (versao, pagina, resposta) => {
        if (versao !== geracao || estado.cargas[0]?.proxima !== pagina) return false;
        const linhas = resposta.tarefas.map((tarefa) => ({
          id: tarefa.id,
          workspace: "workspace",
          space: tarefa.espaco,
          list: tarefa.lista,
          title: tarefa.titulo,
          originalStatus: tarefa.situacao,
          statusType: tarefa.tipo,
          dueAt: tarefa.prazo,
          closedAt: tarefa.fechadaEm,
        }));
        estado = receberPagina(
          estado,
          "conexao",
          "workspace",
          pagina,
          linhas,
          resposta.proxima === null,
        );
        if (resposta.proxima === null) estado = concluirCarga(estado, "conexao", "workspace");
        return true;
      },
    });
  return {
    simulado,
    avancar,
    estado: () => estado,
    revogar: () => {
      autorizada = false;
    },
    trocarGeracao: () => {
      geracao++;
    },
  };
}

it("retoma 201 tarefas por páginas e só publica o retrato ao concluir", async () => {
  const b = bancada(201);
  expect(await b.avancar()).toEqual({ situacao: "avancou", proxima: 1 });
  expect(b.estado().tarefas).toEqual([]);
  expect(await b.avancar()).toEqual({ situacao: "avancou", proxima: 2 });
  expect(await b.avancar()).toEqual({ situacao: "concluiu" });
  expect(b.estado().tarefas).toHaveLength(201);
  expect(new Set(b.estado().tarefas.map(({ id }) => id)).size).toBe(201);
});

it("limite aguarda sem avançar, e retomada usa a mesma página", async () => {
  const b = bancada(1);
  b.simulado.limitarProxima("acesso-sintetico", 12);
  expect(await b.avancar()).toEqual({ situacao: "aguardar", segundos: 12 });
  expect(b.estado().cargas[0]?.proxima).toBe(0);
  expect(await b.avancar()).toEqual({ situacao: "concluiu" });
  expect(b.estado().tarefas).toHaveLength(1);
});

it("geração modificada impede publicar e uma conexão revogada não chama o provedor", async () => {
  const b = bancada(1);
  b.trocarGeracao();
  expect(await b.avancar()).toEqual({ situacao: "obsoleta" });
  expect(b.estado().tarefas).toEqual([]);
  expect(b.estado().cargas[0]?.proxima).toBe(0);
  b.revogar();
  const antes = b.simulado.quantidadeDePedidos();
  expect(await b.avancar()).toEqual({ situacao: "revogada" });
  expect(b.simulado.quantidadeDePedidos()).toBe(antes);
});
