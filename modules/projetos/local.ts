/** Projetos sobre a cópia do titular, com a mesma montagem do servidor. */
import { diaCivilDe, type Fuso, type Instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { leituraDasTarefasDoMotor } from "@app/tarefas/local";
import { VINCULOS } from "./contrato.ts";
import { emAberto } from "./dominio.ts";
import {
  comInicio,
  type ItemLido,
  juntarTarefas,
  type LigacaoGuardada,
  type LinhaDaTarefa,
  montarDetalhe,
  montarEscolha,
  montarGrupos,
  montarProjetoDaTarefa,
  montarProjetos,
  montarProjetosDoRegistro,
  montarVinculosDasTarefas,
  type ProjetoGuardado,
  semProjeto,
  type TarefaResumida,
} from "./lib/montagem.ts";

/**
 * Os comandos de Projetos que a fila do Mac leva. Desfazer uma exclusão ou um desvínculo não entra:
 * antes de sair, desfaz-se a própria operação; depois, é o serviço que restaura.
 */
export const catalogoLocalDeProjetos: Catalogo = {
  criarProjeto: {
    type: "projeto",
    acao: "criar",
    campos: ["name"],
    camposOpcionais: ["description", "cover_scene"],
  },
  editarProjeto: { type: "projeto", acao: "editar" },
  arquivarProjeto: { type: "projeto", acao: "editar" },
  desarquivarProjeto: { type: "projeto", acao: "editar" },
  excluirProjeto: { type: "projeto", acao: "excluir" },
  vincularTarefa: { type: "projeto_da_tarefa", acao: "editar", semRegistro: { project: null } },
  vincularRegistro: {
    type: "vinculo_de_projeto",
    acao: "criar",
    campos: ["project", "kind", "target"],
  },
  desvincularRegistro: { type: "vinculo_de_projeto", acao: "excluir" },
};

/** O que desfaz cada exclusão: antes de ela sair, basta tirar a operação da fila. */
export const DESFAZ: Readonly<Record<string, string>> = {
  restaurarProjeto: "excluirProjeto",
  refazerVinculo: "desvincularRegistro",
};

export const ehDeProjeto = (comando: string) =>
  Object.hasOwn(catalogoLocalDeProjetos, comando) || Object.hasOwn(DESFAZ, comando);

/** Quantas tarefas em aberto a página oferece para ligar, como no serviço. */
const EM_ABERTO = 500;

/**
 * Como o Mac lê um tipo de registro que se liga a um projeto. Quem monta o aplicativo entrega o
 * registro, na ordem do serviço: Projetos não conhece nenhum deles. Sem `ler`, a cópia não traz
 * aquele tipo, e o item aparece sem nome até a internet voltar.
 */
export interface TipoNoAparelho {
  tipo: string;
  titulo: string;
  icone: string;
  ler?(visao: Visao, alvos: readonly string[]): ReadonlyMap<string, ItemLido>;
  listar?(
    visao: Visao,
    limite: number,
  ): readonly { id: string; titulo: string; situacao: string | null }[];
}

export type RegistroNoAparelho = readonly TipoNoAparelho[];

type Ligacao = LigacaoGuardada & { project_id: string; created_at: string };

export interface LeituraLocalDeProjetos {
  visao: Visao;
  /** Do mais antigo para o mais novo. */
  projetos: readonly ProjetoGuardado[];
  linhas: readonly LinhaDaTarefa[];
  ligacoes: readonly Ligacao[];
  tarefas: readonly TarefaResumida[];
  aulas?: ReadonlyMap<string, readonly TarefaResumida["status"][]>;
}

const texto = (valor: Campos[string] | undefined) => (typeof valor === "string" ? valor : null);
const emOrdem = <Linha extends { id: string; created_at: Date | string }>(a: Linha, b: Linha) =>
  String(a.created_at).localeCompare(String(b.created_at)) || a.id.localeCompare(b.id);

/** A cópia com a fila por cima. As tarefas vêm pela leitura de Tarefas, com as mudanças daqui. */
export async function leituraDosProjetosDoMotor(visao: Visao): Promise<LeituraLocalDeProjetos> {
  const projetos: ProjetoGuardado[] = [];
  const linhas: LinhaDaTarefa[] = [];
  const ligacoes: Ligacao[] = [];
  // O que nasceu neste Mac ainda não tem a hora do serviço: vale a da fila, e fica por último.
  const nascidos = new Map(
    visao.pendencias
      .filter(({ command }) => catalogoLocalDeProjetos[command]?.acao === "criar")
      .map(({ entityId, criadaEm }) => [entityId, criadaEm]),
  );
  const desde = (id: string) => nascidos.get(id) ?? new Date(0).toISOString();
  for (const { type, entity_id: id, version, fields } of visao.registros) {
    const versao = Math.max(1, version);
    if (type === "projeto") {
      const name = texto(fields.name);
      if (name === null) continue;
      projetos.push({
        id,
        version: versao,
        name,
        description: texto(fields.description) ?? "",
        archived: fields.archived === true,
        cover_id: texto(fields.cover_id),
        cover_scene: texto(fields.cover_scene),
        pending_cover_id: texto(fields.pending_cover_id),
        created_at: texto(fields.created_at) ?? desde(id),
      });
    } else if (type === "projeto_da_tarefa") {
      linhas.push({ task_id: id, version: versao, project_id: texto(fields.project) });
    } else if (type === "vinculo_de_projeto") {
      const project_id = texto(fields.project);
      const kind = texto(fields.kind);
      const target_id = texto(fields.target);
      if (!project_id || !kind || !target_id) continue;
      const created_at = texto(fields.created_at) ?? desde(id);
      ligacoes.push({ id, version: versao, project_id, kind, target_id, created_at });
    }
  }
  const tarefas = (await leituraDasTarefasDoMotor(visao).listar())
    .filter((tarefa) => !tarefa.deleted_at)
    .map(({ id, version, title, status, due_on, due_time }) => ({
      id,
      version,
      title,
      status,
      due_on,
      due_time: due_time ?? null,
    }));
  return {
    visao,
    projetos: projetos.sort(emOrdem),
    linhas,
    ligacoes: ligacoes.sort(emOrdem),
    tarefas,
  };
}

/** Os vínculos de tarefa com um projeto que a cópia ainda tem. */
function vivos({ projetos, linhas }: LeituraLocalDeProjetos) {
  const nomes = new Map(projetos.map(({ id, name }) => [id, name]));
  return linhas.flatMap(({ task_id, version, project_id }) => {
    const name = project_id === null ? undefined : nomes.get(project_id);
    return project_id === null || name === undefined
      ? []
      : [{ task_id, version, project_id, name }];
  });
}

interface Agora {
  agora: Instante;
  fuso: Fuso;
}

export async function projetos(leitura: LeituraLocalDeProjetos, { agora, fuso }: Agora) {
  return montarProjetos({
    hoje: diaCivilDe(agora, fuso),
    lidos: leitura.projetos,
    tarefas: juntarTarefas(vivos(leitura), leitura.tarefas),
    ...(leitura.aulas && { aulas: leitura.aulas }),
  });
}

export async function detalheDoProjeto(
  leitura: LeituraLocalDeProjetos,
  { id }: { id: string },
  { agora, fuso }: Agora,
) {
  const lido = leitura.projetos.find((projeto) => projeto.id === id);
  if (!lido) return null;
  // Na ordem do serviço: pelo prazo, sem prazo por último.
  const abertas = lido.archived
    ? []
    : leitura.tarefas
        .filter(emAberto)
        .sort(
          (a, b) =>
            (a.due_on ?? "9999-12-31").localeCompare(b.due_on ?? "9999-12-31") ||
            a.id.localeCompare(b.id),
        )
        .slice(0, EM_ABERTO);
  return montarDetalhe({
    hoje: diaCivilDe(agora, fuso),
    projeto: comInicio(lido, fuso),
    tarefas: juntarTarefas(
      vivos(leitura).filter((vinculo) => vinculo.project_id === id),
      leitura.tarefas,
    ),
    semProjeto: semProjeto(abertas, leitura.linhas, leitura.projetos),
    aulas: leitura.aulas?.get(id) ?? null,
  });
}

export async function projetoDaTarefa(leitura: LeituraLocalDeProjetos, { id }: { id: string }) {
  if (!leitura.tarefas.some((tarefa) => tarefa.id === id)) return null;
  return montarProjetoDaTarefa(
    leitura.linhas.find((linha) => linha.task_id === id),
    leitura.projetos,
  );
}

export async function projetosDasTarefas(leitura: LeituraLocalDeProjetos) {
  return montarVinculosDasTarefas(vivos(leitura));
}

export async function itensDoProjeto(
  leitura: LeituraLocalDeProjetos,
  { id, tipo }: { id: string; tipo?: string | undefined },
  registro: RegistroNoAparelho,
) {
  if (!leitura.projetos.some((projeto) => projeto.id === id)) return null;
  const tipos = new Map(registro.map((um) => [um.tipo, um]));
  const grupos = await montarGrupos(
    leitura.ligacoes.filter((ligacao) => ligacao.project_id === id),
    tipos,
    tipo,
    async (nome, alvos) => {
      const ler = tipos.get(nome)?.ler;
      if (!ler) return () => ({ indisponivel: "sem_internet" });
      const lidos = ler(leitura.visao, alvos);
      return (alvo) => lidos.get(alvo) ?? { indisponivel: "excluido" };
    },
  );
  return { grupos };
}

export async function registrosVinculaveis(
  leitura: LeituraLocalDeProjetos,
  { id, tipo }: { id: string; tipo?: string | undefined },
  registro: RegistroNoAparelho,
) {
  if (!leitura.projetos.some((projeto) => projeto.id === id)) return null;
  // Sem internet, só se escolhe o que a cópia traz.
  const alcancados = registro.filter((um) => um.listar);
  const escolhido = alcancados.find((um) => um.tipo === tipo) ?? alcancados[0];
  const lidos = escolhido?.listar?.(leitura.visao, VINCULOS.escolha) ?? [];
  const ligados = new Set(
    leitura.ligacoes
      .filter((ligacao) => ligacao.project_id === id && ligacao.kind === escolhido?.tipo)
      .map((ligacao) => ligacao.target_id),
  );
  return montarEscolha(alcancados, escolhido?.tipo ?? null, lidos, ligados);
}

export async function projetosDoRegistro(
  leitura: LeituraLocalDeProjetos,
  { tipo, alvo }: { tipo: string; alvo: string },
  registro: RegistroNoAparelho,
) {
  // Sem leitura do tipo, quem pergunta é a tela do próprio registro: ele existe.
  const ler = registro.find((um) => um.tipo === tipo)?.ler;
  if (ler) {
    const lido = ler(leitura.visao, [alvo]).get(alvo);
    if (!lido || "indisponivel" in lido) return null;
  }
  return montarProjetosDoRegistro(
    leitura.projetos,
    new Map(
      leitura.ligacoes
        .filter((ligacao) => ligacao.kind === tipo && ligacao.target_id === alvo)
        .map(({ project_id, id, version }) => [project_id, { id, version }]),
    ),
  );
}

/** Últimas ligações ainda acessíveis na cópia, sem inventar nomes dos tipos ausentes. */
export async function materiaisRecentesNoAparelho(
  leitura: LeituraLocalDeProjetos,
  registro: RegistroNoAparelho,
) {
  const projetos = new Map(
    leitura.projetos
      .filter((projeto) => !projeto.archived)
      .map((projeto) => [projeto.id, projeto.name]),
  );
  const materiais: {
    id: string;
    projeto: string;
    origem: string;
    icone: string;
    titulo: string;
    destino: string;
  }[] = [];
  for (const ligacao of [...leitura.ligacoes].sort((a, b) => emOrdem(b, a))) {
    const projeto = projetos.get(ligacao.project_id);
    const tipo = registro.find((item) => item.tipo === ligacao.kind);
    if (!projeto || !tipo?.ler) continue;
    const item = tipo.ler(leitura.visao, [ligacao.target_id]).get(ligacao.target_id);
    if (!item || "indisponivel" in item) continue;
    materiais.push({
      id: ligacao.id,
      projeto,
      origem: tipo.titulo,
      icone: tipo.icone,
      titulo: item.titulo,
      destino: item.destino,
    });
    if (materiais.length === 3) break;
  }
  return { materiais };
}
