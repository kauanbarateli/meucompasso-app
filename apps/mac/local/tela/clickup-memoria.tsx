/** Exclusivo da montagem da prova de janela. Não importa a rede nem simula o Chaveiro. */
import {
  respostaCatalogo,
  respostaDaAlteracao,
  respostaDaBusca,
  respostaDaOperacao,
  respostaDaTarefaDoClickUp,
} from "@app/clickup/contrato";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { respostaContas } from "@app/conexoes/contrato";
import type { ClickUpData } from "./clickup.tsx";

export function clickUpInMemory(base: PortaDeDados): ClickUpData {
  const mode = location.search.slice(1);
  const id = () => crypto.randomUUID();
  const connection = id();
  const lista = id();
  const task = id();
  const second = id();
  const note = { id: id(), version: 1, text: "", fuso: "UTC" };
  const demo = {
    connects: 0,
    confirmations: 0,
    attempts: 0,
    offline: mode === "offline",
    reject: mode === "reject",
    waiting: mode === "limit",
    loading: mode === "loading",
    lost: mode === "lost",
    revoked: mode === "revoked",
  };
  Reflect.set(window, "clickUpTrial", demo);
  let linked = !["start", "offline", "reject"].includes(mode);
  let imported = linked && mode !== "none";
  const account = "Estúdio Ipê";
  const destination = "Design / Identidade";
  const service = {
    servico: "clickup",
    nome: "ClickUp",
    icone: "plug",
    descricao: "Listas e tarefas",
    entrada: "chave",
    permissoes: [
      { id: "consultar_tarefas", nome: "Consultar tarefas" },
      { id: "alterar_tarefas", nome: "Alterar tarefas" },
    ],
  };
  const now = () => new Date().toISOString();
  const accounts = [connection];
  let checked = 0;
  let original = "A fazer";
  const items = [
    ["workspace", "1", "", "Estúdio Ipê", true],
    ["space", "10", "10", "Design", true],
    ["list", "11", "10", "Identidade", true],
    ["list", "12", "10", "Site e portfólio", true],
    ["space", "20", "20", "Editorial", true],
    ["list", "21", "20", "Pauta", false],
    ["list", "22", "20", "Publicação", true],
  ] as const;
  const catalog = respostaCatalogo.parse({
    itens: items.map(([kind, external_id, space_id, name, selected]) => ({
      id: external_id === "11" ? lista : id(),
      workspace_id: "1",
      kind,
      external_id,
      space_id,
      name,
      selected,
      version: 1,
      loaded_at: now(),
      sem_acesso: mode === "denied" && space_id === "20",
    })),
    situacoes: [
      { id: id(), workspace_id: "1", original_status: "A fazer", local_group: "open", version: 1 },
    ],
    cargas: [],
    perdas: 0,
    descobrindo: false,
    esperando: false,
    semResposta: false,
    falhou: false,
  });
  function remote() {
    return [
      {
        id: task,
        title: "Revisar a capa do catálogo",
        external: "c1",
        space: "Design",
        list: "Identidade",
        status: original,
      },
      {
        id: second,
        title: "Preparar o catálogo para impressão",
        external: "c2",
        space: "Editorial",
        list: "Publicação",
        status: "Em andamento",
      },
    ];
  }
  function local() {
    return imported
      ? remote()
          .filter((row) => catalog.itens.some((i) => i.selected && i.name === row.list))
          .map((row) => ({
            id: row.id,
            version: 1 + checked,
            title: row.title,
            description: "",
            due_on: null,
            status: row.status === "A fazer" ? catalog.situacoes[0]?.local_group : "in_progress",
            source: {
              id: "clickup",
              name: "ClickUp",
              original_status: row.status,
              space: row.space,
              list: row.list,
              outdated: demo.revoked || !linked,
            },
          }))
      : [];
  }
  function results() {
    return remote().map((row) => ({
      conexao: connection,
      conta: account,
      workspace: "Estúdio Ipê",
      id: row.external,
      titulo: row.title,
      espaco: row.space,
      lista: row.list,
      responsaveis: ["Ana"],
      situacao: row.status,
      prazo: null,
      url: null,
    }));
  }
  let proposal: ReturnType<typeof respostaDaOperacao.parse> | undefined;
  function reachable() {
    if (demo.offline) throw new FalhaDeDados("sem_internet", "Sem internet.");
  }
  return {
    ...base,
    conta: base.conta,
    conectarPorChave(request) {
      // Responde só ao marcador efêmero da prova. Nunca copia a chave para o cenário.
      demo.connects++;
      if (
        !request.chave.startsWith("teste-efemero-") ||
        request.servico !== "clickup" ||
        !request.permissoes.includes("consultar_tarefas")
      )
        return Promise.reject(new FalhaDeDados("chave_invalida", ""));
      if (demo.offline || demo.reject)
        return Promise.reject(
          new FalhaDeDados(
            demo.offline ? "sem_internet" : "chave_recusada",
            "Mensagem interna descartável",
          ),
        );
      if (linked && !request.reconectar) accounts.push(id());
      linked = true;
      demo.revoked = false;
      imported = true;
      return Promise.resolve({ conexao: request.reconectar ?? accounts.at(-1) ?? null });
    },
    async consultar(name, params, opts) {
      switch (name) {
        case "contasConectadas":
          return respostaContas.parse({
            servicos: [service],
            conectando: [],
            conexoes: linked
              ? accounts.map((key, n) => ({
                  ...service,
                  id: key,
                  rotulo: n === 0 ? account : "Oficina",
                  version: 1,
                  situacao: demo.revoked ? "precisa_reconectar" : "conectado",
                  motivo: demo.revoked ? "revogada" : null,
                  acesso: "confirmar",
                  permissoes: service.permissoes.map((p) => ({ ...p, concedida: true })),
                  conectadaEm: now(),
                  atualizadaEm: now(),
                }))
              : [],
          });
        case "catalogoClickUp":
          return respostaCatalogo.parse({
            ...catalog,
            tarefas: local().length,
            esperando: demo.waiting,
            cargas: demo.loading ? [{ workspace_id: "1", next_page: 1, quantidade: 24 }] : [],
          });
        case "tarefasClickUp":
          return { conectado: linked && !demo.revoked };
        case "listaDeTarefas": {
          const result = (await base.consultar(name, params, opts)) as {
            tarefas: unknown[];
            sources?: unknown[];
          };
          const extra = local().filter((t) => !params?.status || t.status === params.status);
          return {
            ...result,
            tarefas: [...result.tarefas, ...extra],
            sources: [
              ...(result.sources ?? []),
              ...(imported ? [{ id: "clickup", name: "ClickUp" }] : []),
            ],
          };
        }
        case "detalheDaTarefa":
          return local().find((t) => t.id === params?.id) ?? base.consultar(name, params, opts);
        case "procurarNoClickUp": {
          reachable();
          const matches = results().filter((t) =>
            t.titulo.toLowerCase().includes(params?.termo?.toLowerCase() ?? ""),
          );
          const more = matches.length > 1 && !params?.continuar;
          return respostaDaBusca.parse({
            tarefas: params?.continuar ? matches.slice(1) : matches.slice(0, 1),
            continuar: more ? "pagina-2" : null,
            parcial: more,
            esperarSegundos: null,
            paginas: 1,
            semEspacos: false,
            falhas: [],
          });
        }
        case "tarefaNoClickUp":
          reachable();
          return respostaDaTarefaDoClickUp.parse({
            tarefa: results().find((t) => t.id === params?.identificador) ?? null,
            esperarSegundos: null,
            falhas: [],
          });
        case "alteracaoClickUp": {
          const row = local().find((t) => t.id === params?.tarefa);
          return respostaDaAlteracao.parse({
            id: row?.id,
            version: row?.version,
            titulo: row?.title,
            situacao: row?.source.original_status,
            situacoes: [
              { nome: "A fazer", tipo: "open", grupo: "open" },
              { nome: "Em andamento", tipo: "custom", grupo: "in_progress" },
              { nome: "Concluída", tipo: "closed", grupo: "done" },
            ],
            prazo: null,
            descricao: "Ajustar as margens antes da impressão.",
            conferidaEm: new Date(Date.now() + checked * 1000).toISOString(),
            lida: true,
            falha: null,
            podeAlterar: linked && !demo.revoked,
            fuso: "UTC",
            operacao:
              proposal?.status === "uncertain"
                ? { id: proposal.id, situacao: proposal.status }
                : null,
          });
        }
        case "destinosCriacaoClickUp":
          return { fuso: "UTC", listas: [{ id: lista, conta: account, destino: destination }] };
        case "configuracaoCriacaoClickUp":
          return {
            conta: account,
            destino: destination,
            campos: [],
            membros: [],
            acompanhantes: [],
            responsaveisDaLista: [],
          };
        case "anotacaoClickUp":
          return note;
        case "pessoasComentarioClickUp":
          return { conta: account, responsaveis: [], acompanhantes: [] };
        case "pendentePublicacaoClickUp":
          return { operacao: proposal?.status === "uncertain" ? proposal.id : null };
        case "detalheDaOperacao":
          return respostaDaOperacao.parse(proposal);
        default:
          return base.consultar(name, params, opts);
      }
    },
    async enviar(op) {
      const { command, entity_id, changes } = op;
      switch (command) {
        case "desconectarServico": {
          const n = accounts.indexOf(entity_id as typeof connection);
          if (accounts.length > 1) accounts.splice(n, 1);
          else linked = false;
          break;
        }
        case "escolherListaClickUp": {
          const item = catalog.itens.find((i) => i.id === entity_id);
          if (item)
            for (const row of catalog.itens)
              if (item === row || (item.kind === "space" && row.space_id === item.external_id)) {
                row.selected = !!changes.selected?.next;
                row.version++;
              }
          break;
        }
        case "agruparSituacaoClickUp": {
          const item = catalog.situacoes.find((i) => i.id === entity_id);
          const group = changes.local_group?.next;
          if (item && (group === "open" || group === "in_progress" || group === "done")) {
            item.local_group = group;
            item.version++;
          }
          break;
        }
        case "descobrirClickUp":
        case "iniciarCargaClickUp":
          reachable();
          if (changes.trazer?.next) for (const item of catalog.itens) item.selected = true;
          break;
        case "conferirTarefaClickUp":
          reachable();
          checked++;
          break;
        case "salvarAnotacaoClickUp":
          note.text = String(changes.text?.next);
          note.version++;
          break;
        case "proporAlteracaoClickUp":
        case "proporCriacaoClickUp":
        case "proporComentarioClickUp": {
          const creation = command === "proporCriacaoClickUp";
          const comment = command === "proporComentarioClickUp";
          const fields: Record<string, string> = {
            title: "titulo",
            description: "descricao",
            status: "situacao",
            due_on: "prazo",
            text: "comentario",
            notify_all: "notificar",
          };
          proposal = respostaDaOperacao.parse({
            id: entity_id,
            version: 1,
            status: "proposed",
            reason: null,
            seal: id(),
            expired: false,
            checking: false,
            can_repropose: false,
            repropose_from: null,
            content: {
              title: creation
                ? "Criar tarefa"
                : comment
                  ? "Publicar comentário"
                  : "Revisar a capa do catálogo",
              action: creation
                ? "Criar tarefa no ClickUp"
                : comment
                  ? "Publicar comentário"
                  : "Salvar no ClickUp",
              account,
              destination,
              consequence: "Quem tem acesso à lista verá a mudança.",
              changes: Object.entries(changes).flatMap(([key, value]) =>
                fields[key] && value.next !== "" && value.next !== null
                  ? [
                      {
                        field: fields[key],
                        before: key === "status" ? original : null,
                        after: String(value.next),
                      },
                    ]
                  : [],
              ),
            },
          });
          break;
        }
        case "cancelarOperacao":
          if (proposal) proposal.status = "canceled";
          break;
        case "confirmarOperacao": {
          demo.attempts++;
          reachable();
          if (
            !proposal ||
            entity_id !== proposal.id ||
            proposal.status !== "proposed" ||
            changes.seal?.seen !== proposal.seal ||
            changes.seal?.next !== proposal.seal ||
            changes.status?.next !== "confirmed"
          )
            throw new FalhaDeDados("recusada", "");
          demo.confirmations++;
          proposal.status = demo.lost ? "uncertain" : "done";
          proposal.checking = demo.lost;
          proposal.version++;
          if (!demo.lost)
            original =
              proposal.content?.changes.find((c) => c.field === "situacao")?.after ?? original;
          break;
        }
        default:
          return base.enviar(op);
      }
      return {
        operation_id: op.operation_id,
        entity_id,
        result: "applied",
        code: null,
        message: null,
        version: 1,
      };
    },
  };
}
