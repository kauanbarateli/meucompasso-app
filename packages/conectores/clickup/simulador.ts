import type { TransporteClickUp } from "./tarefas.ts";

export interface TarefaSimuladaClickUp {
  id: string;
  name: string;
  description?: string;
  space: { id: string };
  list: { id: string; name?: string };
  status: { status: string; type: string };
  assignees: readonly { id: string | number; username?: string }[];
  /** Preenchido na subtarefa: o provedor só a lista quando o pedido leva `subtasks`. */
  parent?: string;
  date_closed?: string | null;
  due_date?: string | null;
  url?: string;
}
export interface DadosSimuladosClickUp {
  workspace: string;
  identidade?: string;
  spaces: readonly { id: string; name: string }[];
  folders: Readonly<Record<string, readonly { id: string; name: string }[]>>;
  lists: Readonly<Record<string, readonly { id: string; name: string }[]>>;
  tasks: readonly TarefaSimuladaClickUp[];
}

/** O acesso sintético e os dados pertencem ao ensaio; não usa rede nem guarda conteúdo em logs. */
export function criarClickUpSimulado() {
  const contas = new Map<string, DadosSimuladosClickUp>();
  const espera = new Map<string, { depois: number; segundos: number }>();
  let pedidos = 0;
  const transportar: TransporteClickUp = async (pedido) => {
    pedido.signal.throwIfAborted();
    pedidos++;
    const acesso = pedido.headers.get("authorization") ?? "";
    const conta = contas.get(acesso);
    if (!conta) return new Response(null, { status: 401 });
    const limite = espera.get(acesso);
    if (limite && limite.depois-- <= 0) {
      espera.delete(acesso);
      return new Response(null, {
        status: 429,
        headers: { "retry-after": String(limite.segundos) },
      });
    }
    const url = new URL(pedido.url);
    if (pedido.method !== "GET" || url.origin !== "https://api.clickup.com")
      return new Response(null, { status: 404 });
    const partes = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (partes[0] !== "api" || partes[1] !== "v2") return new Response(null, { status: 404 });
    const [, , tipo, chave, recurso] = partes;
    if (tipo === "user" && !chave)
      return Response.json({ user: { id: conta.identidade ?? "minha" } });
    if (tipo === "team" && !chave)
      return Response.json({
        teams: [{ id: conta.workspace, name: "Espaço de trabalho sintético" }],
      });
    if (tipo === "team" && chave === conta.workspace && recurso === "space")
      return Response.json({ spaces: conta.spaces });
    if (tipo === "space" && recurso === "folder" && chave)
      return Response.json({ folders: conta.folders[chave] ?? [] });
    if ((tipo === "space" || tipo === "folder") && recurso === "list" && chave)
      return Response.json({ lists: conta.lists[chave] ?? [] });
    if (tipo === "task" && chave && !recurso) {
      const tarefa = conta.tasks.find((t) => t.id === chave);
      // O provedor recusa do mesmo jeito a tarefa que não existe e a que a conta não alcança.
      if (!tarefa) return Response.json({ ECODE: "OAUTH_027" }, { status: 401 });
      return Response.json({ ...tarefa, team_id: conta.workspace });
    }
    if (tipo === "team" && chave === conta.workspace && recurso === "task") {
      const numero = Number(url.searchParams.get("page") ?? "0");
      if (!Number.isSafeInteger(numero) || numero < 0) return new Response(null, { status: 400 });
      const responsavel = url.searchParams.get("assignees[]");
      const listas = url.searchParams.getAll("list_ids[]");
      const espacos = url.searchParams.getAll("space_ids[]");
      const comSubtarefas = url.searchParams.get("subtasks") === "true";
      const atribuidas = conta.tasks.filter(
        (t) =>
          (comSubtarefas || !t.parent) &&
          (responsavel === null || t.assignees.some((p) => String(p.id) === responsavel)) &&
          (!listas.length || listas.includes(t.list.id)) &&
          (!espacos.length || espacos.includes(t.space.id)),
      );
      const tasks = atribuidas.slice(numero * 100, (numero + 1) * 100);
      return Response.json({ tasks, last_page: (numero + 1) * 100 >= atribuidas.length });
    }
    return new Response(null, { status: 404 });
  };
  return {
    transportar,
    registrar(acesso: string, dados: DadosSimuladosClickUp) {
      contas.set(acesso, dados);
    },
    revogar(acesso: string) {
      contas.delete(acesso);
    },
    limitarProxima(acesso: string, segundos: number) {
      espera.set(acesso, { depois: 0, segundos });
    },
    /** O limite chega depois de tantos pedidos atendidos. */
    limitarDepois(acesso: string, pedidos: number, segundos: number) {
      espera.set(acesso, { depois: pedidos, segundos });
    },
    quantidadeDePedidos() {
      return pedidos;
    },
  };
}
