import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Comando } from "@app/cliente/dados";
import { BLOCOS_DO_PAINEL_NO_MAC } from "@app/painel/contrato";
import { ID_DO_ESTADO_DO_PAINEL } from "@app/painel/dominio";
import type { AreaLocal, ComandoJunto, LeituraDaArea } from "@app/sync/area";
import type { PortaDoArmazem } from "@app/sync/armazem";

type Block = (typeof BLOCOS_DO_PAINEL_NO_MAC)[number];

// A prévia lê os mesmos nomes, frequência e ordem que o comando confirma.
export const templates = {
  work: {
    name: "Trabalho",
    project: "Próxima entrega",
    tasks: ["Definir o que entregar", "Combinar o prazo com a equipe"],
    habit: "Planejar o dia",
    days: 5,
    first: ["projetos", "tarefas", "agenda"],
  },
  school: {
    name: "Faculdade",
    project: "Semestre",
    tasks: ["Separar o material das disciplinas", "Anotar as datas das provas"],
    habit: "Revisar a matéria",
    days: 3,
    first: ["estudos", "agenda", "biblioteca"],
  },
  home: {
    name: "Vida pessoal",
    project: "Casa em ordem",
    tasks: ["Fazer a lista de compras", "Separar roupas para doar"],
    habit: "Caminhar",
    days: 3,
    first: ["habitos", "tarefas", "financas"],
  },
  solo: {
    name: "Autônomo",
    project: "Propostas para clientes",
    tasks: ["Revisar o portfólio", "Preparar um orçamento"],
    habit: "Retomar contatos",
    days: 2,
    first: ["projetos", "financas", "agenda"],
  },
} as const satisfies Record<
  string,
  {
    name: string;
    project: string;
    tasks: readonly string[];
    habit: string;
    days: number;
    first: readonly Block[];
  }
>;
export type Choice = keyof typeof templates | "blank";
type Stage = "start" | "model" | "backup" | "done";
export type Progress = { step: Stage; model: Choice; version: number };
const type = "primeira_abertura";
function isChoice(value: unknown): value is Choice {
  return typeof value === "string" && (value === "blank" || Object.hasOwn(templates, value));
}

function bundle(model: Choice, ids: GeradorDeIds): ComandoJunto[] {
  if (model === "blank") return [];
  const { project, tasks, habit, days, first, name } = templates[model];
  const selected = ids.novo();
  const blocks = [...new Set([...first, ...BLOCOS_DO_PAINEL_NO_MAC])].map((id) => ({
    id,
    visible: true,
    size: "estreita",
  }));
  const state = JSON.stringify({
    selected,
    profiles: [{ id: selected, name, blocks, defaults: blocks }],
  });
  return [
    {
      command: "criarProjeto",
      entity_id: ids.novo(),
      observed_version: null,
      changes: { name: { next: project } },
    },
    ...tasks.map((title) => ({
      command: "criarTarefa",
      entity_id: ids.novo(),
      observed_version: null,
      changes: { title: { next: title }, description: { next: "" }, due_on: { next: null } },
    })),
    {
      command: "criarHabito",
      entity_id: ids.novo(),
      observed_version: null,
      changes: { name: { next: habit }, weekly_target: { next: days }, icon: { next: "target" } },
    },
    {
      command: "mudarPainel",
      entity_id: ID_DO_ESTADO_DO_PAINEL,
      observed_version: 1,
      changes: { state: { seen: null, next: state } },
    },
  ];
}

export function advance(
  id: string,
  current: Progress,
  step: Stage,
  model = current.model,
): Comando {
  return {
    command: "avancarPrimeiraAbertura",
    entity_id: id,
    observed_version: current.version,
    changes: {
      step: { seen: current.step, next: step },
      model: { seen: current.model, next: model },
    },
  };
}

function valid(current: Progress, step: unknown, model: unknown) {
  switch (current.step) {
    case "start":
      return (step === "model" || step === "done") && model === "blank";
    case "model":
      return (step === "start" && model === "blank") || step === "backup" || step === "model";
    case "backup":
      return (step === "model" || step === "done") && model === current.model;
    case "done":
      return false;
  }
}

function forbidden(): never {
  throw new Error("O registro de abertura só admite edição.");
}

export function firstRun(disk: PortaDoArmazem, id: string, ids: GeradorDeIds) {
  // Usa a leitura que já abre o banco. Uma área desconhecida ou só com itens excluídos
  // também conta. A revisão do disco impede que outra gravação entre sem nova leitura.
  const marker = "copia." + type + "~" + id;
  const content = (key: string) =>
    key !== "marcos" && key !== marker && !key.startsWith("copia.recibo~");
  let used = true;
  const store: PortaDoArmazem = {
    async carregar() {
      const page = await disk.carregar();
      used =
        page.linhas.some((row) => content(row.id)) ||
        (!page.linhas.some((row) => row.id === marker) &&
          page.linhas.some(
            (row) =>
              row.id !== "marcos" ||
              ("metadados" in row.valor && Number(row.valor.metadados?.mudanca) > 0),
          ));
      return page;
    },
    async gravar(revision, changes) {
      const next = await disk.gravar(revision, changes);
      if (!used && changes.some((change) => change.tipo === "gravar" && content(change.id)))
        used = true;
      return next;
    },
  };
  function read(view: LeituraDaArea): Progress {
    const row = view.registro(type, id);
    const { step, model } = row?.fields ?? {};
    const version = row?.version ?? 1;
    if (!used) {
      if (!row) return { step: "start", model: "blank", version };
      if ((step === "start" || step === "model" || step === "backup") && isChoice(model))
        return { step, model, version };
    }
    return { step: "done", model: "blank", version };
  }
  const area: AreaLocal = {
    consultas: {
      primeiraAbertura: {
        entrada: { safeParse: () => ({ success: true, data: {} }) },
        carregar: read,
        montar: (rows) => rows,
      },
    },
    comandos: {
      avancarPrimeiraAbertura: {
        operacao: "editar",
        versaoExata: true,
        entidade: {
          tipo: type,
          ler(view, key, { agora }) {
            const { step, model, version } = read(view);
            if (id !== key || step === "done") return null;
            return { versao: version, campos: { step, model }, alteradoEm: agora, canal: "mac" };
          },
          inserir: forbidden,
          remover: forbidden,
          atualizar(writer, key, { campos, versao }) {
            writer.gravar({
              type,
              entity_id: key,
              version: versao,
              fields: { step: String(campos.step), model: String(campos.model) },
            });
          },
        },
        campos: {
          safeParse(value) {
            if (
              value &&
              typeof value === "object" &&
              Object.keys(value).length === 2 &&
              "step" in value &&
              "model" in value &&
              typeof value.step === "string" &&
              isChoice(value.model)
            )
              return { success: true, data: { step: value.step, model: value.model } };
            return { success: false };
          },
        },
        impedimento(view, _, fields) {
          return valid(read(view), fields.step, fields.model) ? null : { conflito: "step" };
        },
        // O recibo, a conclusão e os itens comuns passam pelas regras das áreas na mesma transação.
        junto(_view, _key, fields) {
          return fields.step === "done" && isChoice(fields.model) ? bundle(fields.model, ids) : [];
        },
      },
    },
  };
  return { store, area };
}
