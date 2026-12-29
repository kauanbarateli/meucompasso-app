import { beforeEach, describe, expect, it } from "vitest";
import { criarClickUpSimulado, type TarefaSimuladaClickUp } from "../clickup/simulador.ts";
import {
  lerIdentidadeClickUp,
  lerPaginaClickUp,
  listarEspacosClickUp,
  listarListasClickUp,
  listarPastasClickUp,
  listarWorkspacesClickUp,
} from "../clickup/tarefas.ts";

const sinal = new AbortController().signal;
const tarefa = (i: number, responsavel = "minha"): TarefaSimuladaClickUp => ({
  id: `t${i}`,
  name: `Tarefa sintética ${i}`,
  space: { id: "espaco" },
  list: { id: "lista" },
  status: { status: "Em curso", type: "custom" },
  assignees: [{ id: responsavel }],
});
let semUltimaPagina = false;
function preparar(tasks: readonly TarefaSimuladaClickUp[]) {
  const simulador = criarClickUpSimulado({ semUltimaPagina });
  const dados = {
    workspace: "workspace",
    spaces: [{ id: "espaco", name: "Espaço sintético" }],
    folders: { espaco: [{ id: "pasta", name: "Pasta sintética" }] },
    lists: {
      espaco: [{ id: "solta", name: "Lista solta" }],
      pasta: [{ id: "lista", name: "Lista sintética" }],
    },
    tasks,
  };
  simulador.registrar("acesso-a", dados);
  simulador.registrar("acesso-b", dados);
  const pedido = { acesso: "acesso-a", sinal, transportar: simulador.transportar };
  const pagina = (numero: number, acesso = "acesso-a") =>
    lerPaginaClickUp({
      ...pedido,
      acesso,
      workspace: "workspace",
      responsavel: "minha",
      pagina: numero,
      fechadasDesde: "2026-02-14T00:00:00Z",
    });
  return { simulador, pedido, pagina };
}

// A especificação não promete `last_page`: tudo vale com o campo e sem ele.
describe.each([false, true])("leituras (sem last_page: %s)", (sem) => {
  beforeEach(() => {
    semUltimaPagina = sem;
  });

  it("lê a identidade autorizada e os espaços de trabalho pelo transporte injetado", async () => {
    const { pedido } = preparar([]);
    expect(await lerIdentidadeClickUp(pedido)).toEqual({ situacao: "ok", dados: "minha" });
    expect(await listarWorkspacesClickUp(pedido)).toEqual({
      situacao: "ok",
      dados: [{ id: "workspace", nome: "Espaço de trabalho sintético" }],
    });
  });

  it("enumera espaços, pastas e listas sem chamadas fora do transporte fornecido", async () => {
    const { pedido } = preparar([]);
    expect(await listarEspacosClickUp({ ...pedido, workspace: "workspace" })).toEqual({
      situacao: "ok",
      dados: [{ id: "espaco", nome: "Espaço sintético" }],
    });
    expect(await listarPastasClickUp({ ...pedido, espaco: "espaco" })).toEqual({
      situacao: "ok",
      dados: [{ id: "pasta", nome: "Pasta sintética" }],
    });
    expect(await listarListasClickUp({ ...pedido, espaco: "espaco", pasta: "pasta" })).toEqual({
      situacao: "ok",
      dados: [{ id: "lista", nome: "Lista sintética", espaco: "espaco" }],
    });
    expect(await listarListasClickUp({ ...pedido, espaco: "espaco" })).toEqual({
      situacao: "ok",
      dados: [{ id: "solta", nome: "Lista solta", espaco: "espaco" }],
    });
  });

  it("página só retorna as seis tarefas atribuídas dentre 80 acessíveis", async () => {
    const { pagina } = preparar(
      Array.from({ length: 80 }, (_, i) => tarefa(i, i < 6 ? "minha" : "outra")),
    );
    const resultado = await pagina(0);
    expect(resultado.situacao).toBe("ok");
    if (resultado.situacao !== "ok") throw new Error("A página não veio.");
    expect(resultado.dados.tarefas.map(({ id }) => id)).toEqual([
      "t0",
      "t1",
      "t2",
      "t3",
      "t4",
      "t5",
    ]);
    expect(resultado.dados.proxima).toBeNull();
  });

  it("lê 201 tarefas em páginas, inclui subtarefas e preserva identidade em duas conexões", async () => {
    const tarefas = Array.from({ length: 201 }, (_, i) => tarefa(i));
    const { pagina } = preparar(tarefas);
    const paginas = await Promise.all([pagina(0), pagina(1), pagina(2), pagina(0, "acesso-b")]);
    expect(paginas.map((p) => p.situacao)).toEqual(["ok", "ok", "ok", "ok"]);
    if (paginas.some((p) => p.situacao !== "ok")) throw new Error("Faltou página.");
    const dados = paginas.map((p) => (p.situacao === "ok" ? p.dados : null));
    expect(dados.map((p) => p?.tarefas.length)).toEqual([100, 100, 1, 100]);
    expect(dados.map((p) => p?.proxima)).toEqual([1, 2, null, 1]);
    expect(dados[0]?.tarefas[0]?.id).toBe(dados[3]?.tarefas[0]?.id);
  });

  it("limite e revogação não expõem dados, nem repetem a chamada", async () => {
    const { simulador, pagina } = preparar([tarefa(1)]);
    simulador.limitarProxima("acesso-a", 12);
    expect(await pagina(0)).toEqual({ situacao: "limite", esperarSegundos: 12 });
    expect(simulador.quantidadeDePedidos()).toBe(1);
    simulador.revogar("acesso-a");
    expect(await pagina(0)).toEqual({ situacao: "revogada" });
    expect((await pagina(0, "acesso-b")).situacao).toBe("ok");
  });

  it("recusa página inválida sem repetir segredos ou descartar dados silenciosamente", async () => {
    const { pedido } = preparar([]);
    const resposta = { tasks: [{ ...tarefa(1), date_closed: "data-incorreta" }], last_page: true };
    const consultar = () =>
      lerPaginaClickUp({
        ...pedido,
        transportar: async () => Response.json(resposta),
        workspace: "workspace",
        responsavel: "minha",
        pagina: 0,
        fechadasDesde: "2026-02-14T00:00:00Z",
      });
    await expect(consultar()).rejects.toThrow("Não foi possível consultar o serviço de tarefas.");
  });

  it("pede subtarefas e inclui fechadas recentes, sem omitir data inválida", async () => {
    const { pedido } = preparar([]);
    const pedidos: Request[] = [];
    const recentes = [
      { ...tarefa(1), date_closed: String(Date.parse("2026-02-14T00:00:00Z")) },
      { ...tarefa(2), date_closed: String(Date.parse("2026-02-13T23:59:59Z")) },
      tarefa(3),
    ];
    const resultado = await lerPaginaClickUp({
      ...pedido,
      transportar: async (requisicao) => {
        pedidos.push(requisicao);
        return Response.json({ tasks: recentes, last_page: true });
      },
      workspace: "workspace",
      responsavel: "minha",
      pagina: 0,
      fechadasDesde: "2026-02-14T00:00:00Z",
    });
    if (resultado.situacao !== "ok") throw new Error("Faltou página.");
    expect(resultado.dados.tarefas.map(({ id }) => id)).toEqual(["t1", "t3"]);
    const url = new URL(pedidos[0]?.url ?? "");
    expect(url.searchParams.get("subtasks")).toBe("true");
    expect(url.searchParams.get("include_closed")).toBe("true");
    expect(url.searchParams.get("assignees[]")).toBe("minha");
    expect(pedidos[0]?.redirect).toBe("error");
  });

  it("não repete texto ou credenciais de uma falha do transporte", async () => {
    const { pedido } = preparar([]);
    await expect(
      lerPaginaClickUp({
        ...pedido,
        transportar: async () => {
          throw new Error("segredo-sintetico título-sintético");
        },
        workspace: "workspace",
        responsavel: "minha",
        pagina: 0,
        fechadasDesde: "2026-02-14T00:00:00Z",
      }),
    ).rejects.toEqual(new Error("Não foi possível consultar o serviço de tarefas."));
  });

  it("conta a página antes do filtro: cheia de tarefas alheias ainda tem próxima", async () => {
    const { pedido } = preparar([]);
    const pagina = (quantas: number) =>
      lerPaginaClickUp({
        ...pedido,
        transportar: async () =>
          Response.json({
            tasks: Array.from({ length: quantas }, (_, i) => tarefa(i, "outra")),
          }),
        workspace: "workspace",
        responsavel: "minha",
        pagina: 0,
        fechadasDesde: "2026-02-14T00:00:00Z",
      });
    expect(await pagina(100)).toEqual({ situacao: "ok", dados: { tarefas: [], proxima: 1 } });
    expect(await pagina(99)).toEqual({ situacao: "ok", dados: { tarefas: [], proxima: null } });
  });

  it("aceita tarefa sem os campos que a especificação não promete", async () => {
    const { pedido } = preparar([]);
    const { space: _espaco, status: _situacao, ...enxuta } = tarefa(1);
    const resultado = await lerPaginaClickUp({
      ...pedido,
      transportar: async () => Response.json({ tasks: [{ ...enxuta, status: {} }] }),
      workspace: "workspace",
      responsavel: "minha",
      pagina: 0,
      fechadasDesde: "2026-02-14T00:00:00Z",
    });
    expect(resultado).toMatchObject({
      situacao: "ok",
      dados: { tarefas: [{ espaco: "sem-espaco", situacao: "Sem situação" }] },
    });
  });
});
