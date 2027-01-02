import type { TransporteClickUp } from "./tarefas.ts";

export interface TarefaSimuladaClickUp {
  id: string;
  name: string;
  description?: string;
  space: { id: string };
  list: { id: string; name?: string };
  status: { status: string; type: string };
  assignees: readonly { id: string | number; username?: string }[];
  watchers?: readonly { id: string | number; username: string }[];
  /** Preenchido na subtarefa: o provedor só a lista quando o pedido leva `subtasks`. */
  parent?: string;
  date_closed?: string | null;
  due_date?: string | null;
  url?: string;
  markdown_description?: string;
  date_updated?: string;
  date_created?: string;
  creator?: { id: string | number };
}
export interface DadosSimuladosClickUp {
  workspace: string;
  identidade?: string;
  membrosDoEspaco?: readonly { id: number; username: string }[];
  spaces: readonly { id: string; name: string }[];
  folders: Readonly<Record<string, readonly { id: string; name: string }[]>>;
  lists: Readonly<Record<string, readonly { id: string; name: string }[]>>;
  tasks: readonly TarefaSimuladaClickUp[];
  /** As situações de cada lista. Sem elas, a lista tem as três de sempre. */
  statuses?: Readonly<Record<string, readonly { status: string; type: string }[]>>;
  camposObrigatorios?: Readonly<
    Record<
      string,
      readonly {
        id: string;
        name: string;
        type: string;
        required: boolean;
        type_config?: {
          options: readonly { id: string; name?: string; label?: string; orderindex?: number }[];
        };
      }[]
    >
  >;
  membros?: Readonly<Record<string, readonly { id: number; username: string }[]>>;
  acompanhantesDaLista?: Readonly<Record<string, readonly { id: number; username: string }[]>>;
}

export type FalhaDaEscrita =
  | "sem_permissao"
  | "limite_de_uso"
  | "grava_sem_responder"
  | "nao_grava_sem_responder"
  | "grava_tarde";

const SITUACOES = [
  { status: "to do", type: "open" },
  { status: "in progress", type: "custom" },
  { status: "complete", type: "closed" },
];
/** O atraso da escrita que grava tarde, pelo relógio do simulador. */
const ATRASO = 30_000;

/** O acesso sintético e os dados pertencem ao ensaio; não usa rede nem guarda conteúdo em logs. */
export function criarClickUpSimulado({ semUltimaPagina = false } = {}) {
  const contas = new Map<string, DadosSimuladosClickUp>();
  /** Espaços ou espaços de trabalho que a chave, viva, não alcança. */
  const negados = new Set<string>();
  const espera = new Map<string, { depois: number; segundos: number }>();
  let pedidos = 0;
  let relogio = Date.parse("2026-03-16T14:00:00Z");
  const falhas: FalhaDaEscrita[] = [];
  const atrasadas: { em: number; gravar: () => void }[] = [];
  const escritas: { tarefa: string; corpo: Record<string, unknown> }[] = [];
  const gravacoes: { tarefa: string; em: number }[] = [];
  const publicacoes: { tipo: string; destino: string; corpo: Record<string, unknown> }[] = [];
  const comentarios = new Map<
    string,
    { id: string; text: string; comment_text: string; user: { id: string }; date: string }[]
  >();
  let proximoId = 0;

  const achar = (conta: DadosSimuladosClickUp, id: string) =>
    conta.tasks.find((tarefa) => tarefa.id === id);
  const situacoesDe = (conta: DadosSimuladosClickUp, lista: string) =>
    conta.statuses?.[lista] ?? SITUACOES;
  function aplicar(
    conta: DadosSimuladosClickUp,
    tarefa: TarefaSimuladaClickUp,
    corpo: Record<string, unknown>,
  ) {
    const mudancas: Partial<TarefaSimuladaClickUp> = {};
    if (typeof corpo.status === "string") {
      const tipo = situacoesDe(conta, tarefa.list.id).find((s) => s.status === corpo.status)?.type;
      mudancas.status = { status: corpo.status, type: tipo ?? "custom" };
      mudancas.date_closed = tipo === "closed" || tipo === "done" ? String(relogio) : null;
    }
    if ("due_date" in corpo) {
      mudancas.due_date = corpo.due_date === null ? null : String(corpo.due_date);
    }
    if (typeof corpo.markdown_content === "string") {
      mudancas.markdown_description = corpo.markdown_content;
      mudancas.description = corpo.markdown_content.replace(/[*_`#>]/gu, "").trim();
    }
    if (corpo.assignees && typeof corpo.assignees === "object") {
      const { add, rem } = corpo.assignees as { add?: unknown; rem?: unknown };
      const removidos = new Set(Array.isArray(rem) ? rem.map(String) : []);
      const responsaveis = tarefa.assignees.filter((pessoa) => !removidos.has(String(pessoa.id)));
      for (const id of Array.isArray(add) ? add : []) {
        if (!responsaveis.some((pessoa) => String(pessoa.id) === String(id)))
          responsaveis.push({ id });
      }
      mudancas.assignees = responsaveis;
    }
    Object.assign(tarefa, mudancas, { date_updated: String(relogio) });
    gravacoes.push({ tarefa: tarefa.id, em: relogio });
  }

  async function escrever(conta: DadosSimuladosClickUp, id: string, pedido: Request) {
    const tarefa = achar(conta, id);
    if (!tarefa) return new Response(null, { status: 404 });
    const corpo = (await pedido.json()) as Record<string, unknown>;
    escritas.push({ tarefa: id, corpo });
    const gravar = () => aplicar(conta, tarefa, corpo);
    const semResposta = () => {
      throw new TypeError("A resposta se perdeu.");
    };
    switch (falhas.shift()) {
      case "sem_permissao":
        return new Response(null, { status: 403 });
      case "limite_de_uso":
        return new Response(null, { status: 429, headers: { "retry-after": "60" } });
      case "grava_sem_responder":
        gravar();
        return semResposta();
      case "nao_grava_sem_responder":
        return semResposta();
      case "grava_tarde":
        atrasadas.push({ em: relogio + ATRASO, gravar });
        return semResposta();
      default:
        gravar();
        return Response.json({ id });
    }
  }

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
    if (url.origin !== "https://api.clickup.com") return new Response(null, { status: 404 });
    const partes = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (partes[0] !== "api" || partes[1] !== "v2") return new Response(null, { status: 404 });
    const [, , tipo, chave, recurso] = partes;
    if (chave && negados.has(`${acesso}:${chave}`)) return new Response(null, { status: 401 });
    if (
      pedido.method === "POST" &&
      chave &&
      ((tipo === "task" && recurso === "comment") || (tipo === "list" && recurso === "task"))
    ) {
      if (tipo === "task" && !achar(conta, chave)) return new Response(null, { status: 404 });
      const lista = Object.entries(conta.lists).find(([, itens]) =>
        itens.some((item) => item.id === chave),
      );
      if (tipo === "list" && !lista) return new Response(null, { status: 404 });
      const corpo = (await pedido.json()) as Record<string, unknown>;
      // Como na API: os obrigatórios só são cobrados quando o pedido manda cobrar.
      if (tipo === "list" && corpo.check_required_custom_fields === true) {
        const enviados = new Set(
          (Array.isArray(corpo.custom_fields) ? corpo.custom_fields : []).map(
            (campo: { id?: unknown }) => campo.id,
          ),
        );
        if (conta.camposObrigatorios?.[chave]?.some((c) => c.required && !enviados.has(c.id)))
          return Response.json({ err: "Campo obrigatório ausente." }, { status: 400 });
      }
      publicacoes.push({ tipo: tipo === "task" ? "comentario" : "tarefa", destino: chave, corpo });
      const id = `criado-${++proximoId}`;
      const gravar = () => {
        relogio += 1;
        if (tipo === "task") {
          const lista = comentarios.get(`${acesso}:${chave}`) ?? [];
          lista.push({
            id,
            text: String(corpo.comment_text ?? ""),
            comment_text: String(corpo.comment_text ?? ""),
            user: { id: conta.identidade ?? "minha" },
            date: String(relogio),
          });
          comentarios.set(`${acesso}:${chave}`, lista);
        } else if (lista) {
          const tarefa: TarefaSimuladaClickUp = {
            id,
            name: String(corpo.name ?? ""),
            description: String(corpo.markdown_content ?? ""),
            space: { id: lista[0] },
            list: { id: chave },
            status: { status: "to do", type: "open" },
            assignees: (Array.isArray(corpo.assignees) ? corpo.assignees : []).map((id) => ({
              id,
            })),
            due_date: corpo.due_date == null ? null : String(corpo.due_date),
            date_updated: String(relogio),
            date_created: String(relogio),
            creator: { id: conta.identidade ?? "minha" },
          };
          conta.tasks = [...conta.tasks, tarefa];
        }
      };
      switch (falhas.shift()) {
        case "sem_permissao":
          return new Response(null, { status: 403 });
        case "limite_de_uso":
          return new Response(null, { status: 429 });
        case "grava_sem_responder":
          gravar();
          throw new TypeError("A resposta se perdeu.");
        case "nao_grava_sem_responder":
          throw new TypeError("A resposta se perdeu.");
        case "grava_tarde":
          atrasadas.push({ em: relogio + ATRASO, gravar });
          throw new TypeError("A resposta se perdeu.");
        default:
          gravar();
          return Response.json({ id });
      }
    }
    if (pedido.method === "PUT" && tipo === "task" && chave && !recurso) {
      return escrever(conta, chave, pedido);
    }
    if (pedido.method !== "GET") return new Response(null, { status: 404 });
    if (tipo === "list" && chave && recurso === "task") {
      const tasks = conta.tasks.filter((tarefa) => tarefa.list.id === chave);
      return Response.json({
        tasks: tasks.slice(0, 100),
        ...(!semUltimaPagina && { last_page: tasks.length <= 100 }),
      });
    }
    if (tipo === "list" && chave && recurso === "field")
      return Response.json({ fields: conta.camposObrigatorios?.[chave] ?? [] });
    if (tipo === "list" && chave && recurso === "member")
      return Response.json({ members: conta.membros?.[chave] ?? [] });
    if (tipo === "task" && chave && recurso === "comment")
      return Response.json({ comments: comentarios.get(`${acesso}:${chave}`) ?? [] });
    if (tipo === "task" && chave && !recurso) {
      const tarefa = achar(conta, chave);

      // O provedor recusa do mesmo jeito a tarefa que não existe e a que a conta não alcança.
      if (!tarefa) return Response.json({ ECODE: "OAUTH_027" }, { status: 401 });
      return Response.json({ ...tarefa, team_id: conta.workspace });
    }
    if (tipo === "list" && chave && !recurso) {
      return Response.json({
        id: chave,
        statuses: situacoesDe(conta, chave),
        ...(conta.acompanhantesDaLista?.[chave] && { watchers: conta.acompanhantesDaLista[chave] }),
      });
    }
    if (tipo === "user" && !chave)
      return Response.json({ user: { id: conta.identidade ?? "minha" } });
    if (tipo === "team" && !chave)
      return Response.json({
        teams: [
          {
            id: conta.workspace,
            name: "Espaço de trabalho sintético",
            members: (conta.membrosDoEspaco ?? []).map((user) => ({ user })),
          },
        ],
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
      return Response.json({
        tasks,
        ...(!semUltimaPagina && { last_page: (numero + 1) * 100 >= atribuidas.length }),
      });
    }
    return new Response(null, { status: 404 });
  };
  return {
    transportar,
    registrar(acesso: string, dados: DadosSimuladosClickUp) {
      contas.set(acesso, dados);
    },
    /** A chave segue valendo, e este espaço deixa de responder a ela. */
    negar(acesso: string, espaco: string) {
      negados.add(`${acesso}:${espaco}`);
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
    /** O que chegou pedindo para gravar, com o corpo enviado. */
    escritas,
    gravacoes,
    publicacoes,
    comentarios(acesso: string, tarefa: string) {
      return comentarios.get(`${acesso}:${tarefa}`) ?? [];
    },
    /** Vale para a próxima escrita. */
    falhar(falha: FalhaDaEscrita) {
      falhas.push(falha);
    },
    ler(acesso: string, id: string) {
      const conta = contas.get(acesso);
      return conta && achar(conta, id);
    },
    /** Outra pessoa altera a tarefa na origem. */
    mudar(acesso: string, id: string, corpo: Record<string, unknown>) {
      const conta = contas.get(acesso);
      const tarefa = conta && achar(conta, id);
      if (!conta || !tarefa) throw new Error("Tarefa sintética ausente.");
      relogio += 1_000;
      aplicar(conta, tarefa, corpo);
      gravacoes.pop();
    },
    relogio: () => relogio,
    passarTempo(ms: number) {
      relogio += ms;
      for (const atrasada of atrasadas.splice(0)) {
        if (atrasada.em <= relogio) atrasada.gravar();
        else atrasadas.push(atrasada);
      }
    },
  };
}
