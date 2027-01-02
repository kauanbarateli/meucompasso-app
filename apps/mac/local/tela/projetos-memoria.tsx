/** Só o roteiro importa esta porta. Reutiliza as leituras de Projetos sobre dados inventados. */
import { fuso, instante } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { respostaNotas, TIPO_VINCULAVEL, vinculoDaNota } from "@app/notas/contrato";
import {
  detalheDoProjeto,
  itensDoProjeto,
  type LeituraLocalDeProjetos,
  projetoDaTarefa,
  projetos,
  projetosDasTarefas,
  projetosDoRegistro,
  type RegistroNoAparelho,
  registrosVinculaveis,
} from "@app/projetos/local";
import type { Tarefa } from "@app/tarefas/dominio";

type Projeto = LeituraLocalDeProjetos["projetos"][number];
type Vinculo = LeituraLocalDeProjetos["ligacoes"][number];
type Linha = LeituraLocalDeProjetos["linhas"][number];
const agora = { agora: instante(new Date().toISOString()), fuso: fuso("America/Fortaleza") };

export function projetosEmMemoria(base: PortaDeDados): PortaDeDados {
  const indisponivel = location.search.includes("sem-projetos");
  const ativos = new Map<string, Projeto>();
  const excluidos = new Map<string, Projeto>();
  for (const [n, name, cover_scene] of [
    ["1", "Atlas da costa", "farol"],
    ["2", "Oficina de gravura", "casario"],
    ["3", "Diário de viagem", "trem"],
  ] as const) {
    const id = `10000000-0000-7000-8000-00000000000${n}`;
    ativos.set(id, {
      id,
      version: 1,
      name,
      description: n === "1" ? "Ilustrações e mapas das praias do litoral." : "",
      archived: false,
      cover_scene,
      cover_id: null,
      pending_cover_id: null,
      created_at: agora.agora,
    });
  }
  const tarefas = new Map<string, Linha>();
  const notas = new Map<string, Vinculo>();
  const remocoes = new Set<string>();
  let falhar = false;
  window.addEventListener("recusar-gravacao", () => {
    falhar = true;
  });
  async function leitura(): Promise<LeituraLocalDeProjetos> {
    const { tarefas: lista } = (await base.consultar("listaDeTarefas")) as { tarefas: Tarefa[] };
    return {
      visao: { registros: [], pendencias: [] },
      projetos: [...ativos.values()],
      linhas: [...tarefas.values()],
      ligacoes: [...notas.values()].filter((item) => !remocoes.has(item.id)),
      tarefas: lista.map((tarefa) => ({ ...tarefa, due_time: tarefa.due_time ?? null })),
    };
  }
  async function tipos(): Promise<RegistroNoAparelho> {
    const { items } = respostaNotas.parse(await base.consultar("notas"));
    return [
      {
        ...TIPO_VINCULAVEL,
        listar: () => items.map((nota) => ({ id: nota.id, ...vinculoDaNota(nota) })),
        ler: () => new Map(items.map((nota) => [String(nota.id), vinculoDaNota(nota)])),
      },
    ];
  }
  return {
    conta: base.conta,
    async consultar(nome, params = {}, opcoes) {
      const id = params.id ?? "";
      switch (nome) {
        case "projetos":
          return projetos(await leitura(), agora);
        case "projetosExcluidos":
          return {
            projetos: [...excluidos.values()].map(({ id, name, version }) => ({
              id,
              nome: name,
              version,
            })),
          };
        case "detalheDoProjeto":
          return detalheDoProjeto(await leitura(), { id }, agora);
        case "projetosDasTarefas":
          if (indisponivel) throw new Error("Área indisponível");
          return projetosDasTarefas(await leitura());
        case "projetoDaTarefa":
          return projetoDaTarefa(await leitura(), { id });
        case "itensDoProjeto":
          return itensDoProjeto(await leitura(), { id, tipo: params.tipo }, await tipos());
        case "registrosVinculaveis":
          return registrosVinculaveis(await leitura(), { id, tipo: params.tipo }, await tipos());
        case "projetosDoRegistro":
          return projetosDoRegistro(
            await leitura(),
            { tipo: params.tipo ?? "", alvo: params.alvo ?? "" },
            await tipos(),
          );
        default:
          return base.consultar(nome, params, opcoes);
      }
    },
    async enviar(pedido) {
      const { command, operation_id, entity_id: id, changes, observed_version } = pedido;
      const version = (observed_version ?? 0) + 1;
      if (falhar) {
        falhar = false;
        throw new Error("Falha de prova");
      }
      const projeto = ativos.get(id) ?? excluidos.get(id);
      switch (command) {
        case "criarProjeto":
          ativos.set(id, {
            id,
            version,
            name: String(changes.name?.next),
            description: String(changes.description?.next ?? ""),
            archived: false,
            cover_scene:
              typeof changes.cover_scene?.next === "string" ? changes.cover_scene.next : null,
            cover_id: null,
            pending_cover_id: null,
            created_at: agora.agora,
          });
          break;
        case "editarProjeto":
        case "arquivarProjeto":
        case "desarquivarProjeto":
          if (!projeto) throw new Error(command);
          Object.assign(
            projeto,
            Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value.next])),
            { version },
          );
          break;
        case "excluirProjeto":
        case "restaurarProjeto":
          if (!projeto) throw new Error(command);
          ativos.delete(id);
          excluidos.delete(id);
          (command === "excluirProjeto" ? excluidos : ativos).set(id, { ...projeto, version });
          break;
        case "esvaziarProjetosExcluidos":
          if (id !== base.conta || observed_version !== null || Object.keys(changes).length)
            throw new Error(command);
          excluidos.clear();
          break;
        case "vincularTarefa":
          tarefas.set(id, {
            task_id: id,
            project_id: changes.project?.next as string | null,
            version,
          });
          break;
        case "vincularRegistro":
          if (changes.kind?.next !== "nota") throw new Error(command);
          notas.set(id, {
            id,
            version,
            kind: "nota",
            target_id: String(changes.target?.next),
            project_id: String(changes.project?.next),
            created_at: agora.agora,
          });
          break;
        case "desvincularRegistro":
          remocoes.add(id);
          break;
        case "refazerVinculo":
          remocoes.delete(id);
          break;
        default:
          return base.enviar(pedido);
      }
      return { operation_id, entity_id: id, version, result: "applied", message: null, code: null };
    },
  };
}
