import type { TransporteClickUp } from "./tarefas.ts";

export interface TarefaSimuladaClickUp {
  id: string;
  name: string;
  description?: string;
  space: { id: string };
  list: { id: string };
  status: { status: string; type: string };
  assignees: readonly { id: string | number }[];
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
  const espera = new Map<string, number>();
  let pedidos = 0;
  const transportar: TransporteClickUp = async (pedido) => {
    pedido.signal.throwIfAborted();
    pedidos++;
    const acesso = pedido.headers.get("authorization") ?? "";
    const conta = contas.get(acesso);
    if (!conta) return new Response(null, { status: 401 });
    const segundos = espera.get(acesso);
    if (segundos !== undefined) {
      espera.delete(acesso);
      return new Response(null, { status: 429, headers: { "retry-after": String(segundos) } });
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
    if (tipo === "team" && chave === conta.workspace && recurso === "task") {
      const numero = Number(url.searchParams.get("page") ?? "0");
      if (!Number.isSafeInteger(numero) || numero < 0) return new Response(null, { status: 400 });
      const responsavel = url.searchParams.get("assignees[]");
      const atribuidas = conta.tasks.filter((t) =>
        t.assignees.some((p) => String(p.id) === responsavel),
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
      espera.set(acesso, segundos);
    },
    quantidadeDePedidos() {
      return pedidos;
    },
  };
}
