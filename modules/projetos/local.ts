/**
 * Projetos sobre a cópia do titular, com a mesma montagem do servidor. No app sem conta, a área que
 * grava no aparelho, com os nomes, os formatos e as regras do serviço.
 */
import { diaCivilDe, type Fuso, type Instante, instante } from "@app/base/tempo";
import type {
  AreaLocal,
  CamposDaArea,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  LeituraDaArea,
  Momento,
  Validador,
} from "@app/sync/area";
import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { areaDeTarefas, leituraDasTarefasDoMotor } from "@app/tarefas/local";
import {
  arquivamentoDeProjeto,
  desarquivamentoDeProjeto,
  edicaoDeProjeto,
  itensPedidos,
  novoProjeto,
  novoVinculo,
  projetoPedido,
  refazimentoDeVinculo,
  registroPedido,
  registrosPedidos,
  restauracaoDeProjeto,
  semEntrada,
  VINCULOS,
  vinculoDaTarefa,
} from "./contrato.ts";
import {
  aceitaVinculo,
  emAberto,
  projetoNovo,
  RECUSAS_DE_VINCULO,
  recusaDoTipoVinculavel,
} from "./dominio.ts";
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
  montarProjetosParaEstudos,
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

export interface LinhasDeProjetos {
  /** Do mais antigo para o mais novo. */
  projetos: readonly ProjetoGuardado[];
  linhas: readonly LinhaDaTarefa[];
  ligacoes: readonly Ligacao[];
  tarefas: readonly TarefaResumida[];
  aulas?: ReadonlyMap<string, readonly TarefaResumida["status"][]>;
}

/** As linhas lidas da cópia de quem tem conta, com ela: é dela que os tipos ligados se leem. */
export interface LeituraLocalDeProjetos extends LinhasDeProjetos {
  visao: Visao;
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
function vivos({ projetos, linhas }: LinhasDeProjetos) {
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

export async function projetos(leitura: LinhasDeProjetos, { agora, fuso }: Agora) {
  return montarProjetos({
    hoje: diaCivilDe(agora, fuso),
    lidos: leitura.projetos,
    tarefas: juntarTarefas(vivos(leitura), leitura.tarefas),
    ...(leitura.aulas && { aulas: leitura.aulas }),
  });
}

export async function detalheDoProjeto(
  leitura: LinhasDeProjetos,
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

export async function projetoDaTarefa(leitura: LinhasDeProjetos, { id }: { id: string }) {
  if (!leitura.tarefas.some((tarefa) => tarefa.id === id)) return null;
  return montarProjetoDaTarefa(
    leitura.linhas.find((linha) => linha.task_id === id),
    leitura.projetos,
  );
}

export async function projetosDasTarefas(leitura: LinhasDeProjetos) {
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

interface Material {
  id: string;
  projeto: string;
  origem: string;
  icone: string;
  titulo: string;
  destino: string;
}

type Mostrado = Pick<Material, "origem" | "icone" | "titulo" | "destino">;

/** As três ligações mais novas, em projetos abertos, que ainda têm o que mostrar. */
function materiaisMaisNovos(
  { projetos, ligacoes }: Pick<LinhasDeProjetos, "projetos" | "ligacoes">,
  mostrar: (ligacao: Ligacao) => Mostrado | undefined,
) {
  const abertos = new Map(
    projetos.filter((projeto) => !projeto.archived).map((projeto) => [projeto.id, projeto.name]),
  );
  const materiais: Material[] = [];
  for (const ligacao of [...ligacoes].sort((a, b) => emOrdem(b, a))) {
    const projeto = abertos.get(ligacao.project_id);
    const mostrado = projeto === undefined ? undefined : mostrar(ligacao);
    if (projeto === undefined || !mostrado) continue;
    materiais.push({ id: ligacao.id, projeto, ...mostrado });
    if (materiais.length === 3) break;
  }
  return { materiais };
}

const mostrado = (
  tipo: { titulo: string; icone: string },
  item: ItemLido | undefined,
): Mostrado | undefined =>
  item && !("indisponivel" in item)
    ? { origem: tipo.titulo, icone: tipo.icone, titulo: item.titulo, destino: item.destino }
    : undefined;

/** Últimas ligações ainda acessíveis na cópia, sem inventar nomes dos tipos ausentes. */
export async function materiaisRecentesNoAparelho(
  leitura: LeituraLocalDeProjetos,
  registro: RegistroNoAparelho,
) {
  return materiaisMaisNovos(leitura, ({ kind, target_id }) => {
    const tipo = registro.find((item) => item.tipo === kind);
    return tipo?.ler && mostrado(tipo, tipo.ler(leitura.visao, [target_id]).get(target_id));
  });
}

/*
 * A área do app sem conta. Um registro por projeto, um por tarefa que já foi ligada e um por
 * ligação com registro de outro módulo. Excluir só marca o projeto: as ligações ficam guardadas,
 * e restaurar as devolve. Nada se apaga sozinho.
 */

const PROJETO = "projeto";
const DA_TAREFA = "projeto_da_tarefa";
const VINCULO = "vinculo_de_projeto";
/** A ponte recusa mensagem grande: cada transação do esvaziar leva um lote. */
const LOTE_DO_ESVAZIAR = 1_000;

/**
 * Como o app lê um tipo de registro que se liga a um projeto. Quem monta o app entrega o registro,
 * na ordem em que os tipos aparecem: Projetos não conhece nenhum deles.
 */
export interface TipoNoApp {
  /** De quem é o tipo. O Cofre é recusado. */
  modulo: string;
  tipo: string;
  titulo: string;
  icone: string;
  /** Os alvos que faltarem na resposta aparecem como excluídos. */
  ler(leitura: LeituraDaArea, alvos: readonly string[]): ReadonlyMap<string, ItemLido>;
  listar(
    leitura: LeituraDaArea,
    limite: number,
  ): readonly { id: string; titulo: string; situacao: string | null }[];
}

interface Marcas {
  changed_at: Instante;
  changed_channel: string;
}
interface ProjetoGravado extends Marcas {
  name: string;
  description: string;
  archived: boolean;
  cover_id: string | null;
  cover_scene: string | null;
  pending_cover_id: string | null;
  created_at: Instante;
  deleted_at: Instante | null;
}
interface DaTarefaGravada extends Marcas {
  project: string | null;
}
interface VinculoGravado extends Marcas {
  project: string;
  kind: string;
  target: string;
  created_at: Instante;
  removed_at: Instante | null;
}

const campos = <Gravado>(registro: RegistroLocal) => registro.fields as unknown as Gravado;

function gravado<Gravado extends Marcas>(leitura: LeituraDaArea, tipo: string, id: string) {
  const registro = leitura.registro(tipo, id);
  return registro && { versao: registro.version, campos: campos<Gravado>(registro) };
}

const projetoGravado = (leitura: LeituraDaArea, id: string) =>
  gravado<ProjetoGravado>(leitura, PROJETO, id)?.campos;

function gravar<Gravado extends Marcas>(
  escrita: EscritaDaArea,
  type: string,
  id: string,
  version: number,
  novos: Gravado,
) {
  escrita.gravar({ type, entity_id: id, version, fields: novos as unknown as Campos });
}

/** Muda parte de um registro que a pergunta anterior já leu. */
function mudar<Gravado extends Marcas>(
  escrita: EscritaDaArea,
  type: string,
  id: string,
  version: number,
  mudanca: Partial<Gravado>,
) {
  const antes = gravado<Gravado>(escrita, type, id);
  if (!antes) throw new Error("Registro de Projetos ausente durante a gravação.");
  gravar(escrita, type, id, version, { ...antes.campos, ...mudanca });
}

const projetosGravados = (leitura: LeituraDaArea) =>
  leitura.registros(PROJETO).map((registro) => ({
    id: registro.entity_id,
    version: registro.version,
    ...campos<ProjetoGravado>(registro),
  }));

const projetosNaoExcluidos = (leitura: LeituraDaArea) =>
  projetosGravados(leitura)
    .filter((projeto) => projeto.deleted_at === null)
    .sort(emOrdem);

/** Os projetos que a busca do app olha: os que não estão excluídos, como no serviço. */
export const projetosParaBusca = (leitura: LeituraDaArea) =>
  projetosGravados(leitura)
    .filter((projeto) => projeto.deleted_at === null)
    .map(({ id, name, archived, changed_at }) => ({
      id,
      titulo: name,
      texto: "",
      origem: archived ? "Arquivado" : null,
      mudadoEm: changed_at,
    }));

const ligacoesAtivas = (leitura: LeituraDaArea): Ligacao[] =>
  leitura
    .registros(VINCULO)
    .flatMap((registro) => {
      const { project, kind, target, created_at, removed_at } = campos<VinculoGravado>(registro);
      if (removed_at !== null) return [];
      const { entity_id: id, version } = registro;
      return [{ id, version, project_id: project, kind, target_id: target, created_at }];
    })
    .sort(emOrdem);

/** As tarefas visíveis, pela consulta de Tarefas: o formato gravado delas é só de Tarefas. */
function tarefasVisiveis(leitura: LeituraDaArea, momento: Momento): TarefaResumida[] {
  const lista = areaDeTarefas.consultas.listaDeTarefas as ConsultaLocal<object, TarefaResumida[]>;
  return lista
    .carregar(leitura, {}, momento)
    .map(({ id, version, title, status, due_on, due_time }) => ({
      id,
      version,
      title,
      status,
      due_on,
      due_time: due_time ?? null,
    }));
}

const linhasDaArea = (leitura: LeituraDaArea, momento: Momento): LinhasDeProjetos => ({
  projetos: projetosNaoExcluidos(leitura),
  linhas: leitura.registros(DA_TAREFA).map((registro) => ({
    task_id: registro.entity_id,
    version: registro.version,
    project_id: campos<DaTarefaGravada>(registro).project,
  })),
  ligacoes: ligacoesAtivas(leitura),
  tarefas: tarefasVisiveis(leitura, momento),
});

/** As aulas dos cursos ligados, por projeto. Quem monta o app entrega: Projetos não lê Estudos. */
export type AulasNoApp = (leitura: LeituraDaArea) => NonNullable<LinhasDeProjetos["aulas"]>;

function consultasDasLinhas(aulasPorProjeto?: AulasNoApp) {
  const ler = (leitura: LeituraDaArea, momento: Momento): LinhasDeProjetos => ({
    ...linhasDaArea(leitura, momento),
    ...(aulasPorProjeto && { aulas: aulasPorProjeto(leitura) }),
  });
  const carregar = (leitura: LeituraDaArea, _entrada: unknown, momento: Momento) =>
    ler(leitura, momento);

  const consultaDeProjetos: ConsultaLocal<object, LinhasDeProjetos> = {
    entrada: semEntrada,
    carregar,
    montar: (linhas, _entrada, momento) => projetos(linhas, momento),
  };
  const consultaDoProjeto: ConsultaLocal<{ id: string }, LinhasDeProjetos> = {
    entrada: projetoPedido,
    carregar,
    montar: (linhas, entrada, momento) => detalheDoProjeto(linhas, entrada, momento),
  };
  const consultaDoProjetoDaTarefa: ConsultaLocal<{ id: string }, LinhasDeProjetos> = {
    entrada: projetoPedido,
    carregar,
    montar: (linhas, entrada) => projetoDaTarefa(linhas, entrada),
  };
  const consultaDosProjetosDasTarefas: ConsultaLocal<object, LinhasDeProjetos> = {
    entrada: semEntrada,
    carregar,
    montar: (linhas) => projetosDasTarefas(linhas),
  };
  const consultaParaEstudos: ConsultaLocal<object, LinhasDeProjetos> = {
    entrada: semEntrada,
    carregar,
    montar: (linhas) => montarProjetosParaEstudos(linhas.projetos, linhas.aulas ?? new Map()),
  };

  return {
    projetos: consultaDeProjetos,
    detalheDoProjeto: consultaDoProjeto,
    projetoDaTarefa: consultaDoProjetoDaTarefa,
    projetosDasTarefas: consultaDosProjetosDasTarefas,
    projetosParaEstudos: consultaParaEstudos,
  };
}

const consultaDosExcluidos: ConsultaLocal<object, ReturnType<typeof projetosGravados>> = {
  entrada: semEntrada,
  carregar: (leitura) => projetosGravados(leitura).filter((um) => um.deleted_at !== null),
  montar: (excluidos) => ({
    // Do que saiu por último para o mais antigo.
    projetos: excluidos
      .sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)) || emOrdem(a, b))
      .map(({ id, name, version }) => ({ id, nome: name, version })),
  }),
};

type Lidos = ReadonlyMap<string, ReadonlyMap<string, ItemLido>>;

const APAGADO: ItemLido = { indisponivel: "excluido" };
const SEM_ACESSO: ItemLido = { indisponivel: "sem_acesso" };

/** Cada tipo se lê uma vez, com todos os alvos que as ligações pedem. */
function lerLigados(
  leitura: LeituraDaArea,
  ligacoes: readonly Ligacao[],
  tipos: ReadonlyMap<string, TipoNoApp>,
): Lidos {
  const porTipo = Map.groupBy(ligacoes, ({ kind }) => kind);
  return new Map(
    [...porTipo].flatMap(([nome, grupo]) => {
      const tipo = tipos.get(nome);
      const alvos = grupo.map((ligacao) => ligacao.target_id);
      return tipo ? [[nome, tipo.ler(leitura, alvos)] as const] : [];
    }),
  );
}

function consultasDosVinculos(tipos: ReadonlyMap<string, TipoNoApp>) {
  const itensDoProjeto: ConsultaLocal<
    { id: string; tipo?: string | undefined; fora?: "sim" | undefined },
    { ligacoes: Ligacao[]; lidos: Lidos } | null
  > = {
    entrada: itensPedidos,
    carregar(leitura, { id }) {
      if (!aindaExiste(leitura, id)) return null;
      const ligacoes = ligacoesAtivas(leitura).filter((ligacao) => ligacao.project_id === id);
      return { ligacoes, lidos: lerLigados(leitura, ligacoes, tipos) };
    },
    async montar(carregado, { tipo, fora }) {
      if (!carregado) return null;
      // Nada daqui mora fora do aparelho.
      if (fora) return { grupos: [] };
      const { ligacoes, lidos } = carregado;
      const grupos = await montarGrupos(ligacoes, tipos, tipo, async (nome) => {
        const doTipo = lidos.get(nome);
        return (alvo) => (doTipo ? (doTipo.get(alvo) ?? APAGADO) : SEM_ACESSO);
      });
      return { grupos };
    },
  };

  const registrosVinculaveis: ConsultaLocal<
    { id: string; tipo?: string | undefined },
    {
      tipo: string | null;
      lidos: ReturnType<TipoNoApp["listar"]>;
      ligados: ReadonlySet<string>;
    } | null
  > = {
    entrada: registrosPedidos,
    carregar(leitura, { id, tipo }) {
      if (!aindaExiste(leitura, id)) return null;
      const escolhido = tipos.get(tipo ?? "") ?? [...tipos.values()][0];
      const ligados = ligacoesAtivas(leitura).filter(
        (ligacao) => ligacao.project_id === id && ligacao.kind === escolhido?.tipo,
      );
      return {
        tipo: escolhido?.tipo ?? null,
        lidos: escolhido?.listar(leitura, VINCULOS.escolha) ?? [],
        ligados: new Set(ligados.map((ligacao) => ligacao.target_id)),
      };
    },
    montar: (carregado) =>
      carregado &&
      montarEscolha([...tipos.values()], carregado.tipo, carregado.lidos, carregado.ligados),
  };

  const projetosDoRegistro: ConsultaLocal<
    { tipo: string; alvo: string },
    {
      projetos: ProjetoGuardado[];
      ligacoes: ReadonlyMap<string, { id: string; version: number }>;
    } | null
  > = {
    entrada: registroPedido,
    carregar(leitura, { tipo, alvo }) {
      const lido = tipos.get(tipo)?.ler(leitura, [alvo]).get(alvo);
      if (!lido || "indisponivel" in lido) return null;
      return {
        projetos: projetosNaoExcluidos(leitura),
        ligacoes: new Map(
          ligacoesAtivas(leitura)
            .filter((ligacao) => ligacao.kind === tipo && ligacao.target_id === alvo)
            .map(({ project_id, id, version }) => [project_id, { id, version }]),
        ),
      };
    },
    montar: (carregado) =>
      carregado && montarProjetosDoRegistro(carregado.projetos, carregado.ligacoes),
  };

  const materiaisRecentes: ConsultaLocal<
    object,
    { projetos: ProjetoGuardado[]; ligacoes: Ligacao[]; lidos: Lidos }
  > = {
    entrada: semEntrada,
    carregar(leitura) {
      const ligacoes = ligacoesAtivas(leitura);
      return {
        projetos: projetosNaoExcluidos(leitura),
        ligacoes,
        lidos: lerLigados(leitura, ligacoes, tipos),
      };
    },
    montar: (carregado) =>
      materiaisMaisNovos(carregado, ({ kind, target_id }) => {
        const tipo = tipos.get(kind);
        return tipo && mostrado(tipo, carregado.lidos.get(kind)?.get(target_id));
      }),
  };

  return { itensDoProjeto, registrosVinculaveis, projetosDoRegistro, materiaisRecentes };
}

function aindaExiste(leitura: LeituraDaArea, id: string) {
  return projetoGravado(leitura, id)?.deleted_at === null;
}

const semExclusao = () => {
  throw new Error("Este registro não se exclui por este caminho.");
};

const entidadeDoProjeto: EntidadeLocal = {
  tipo: PROJETO,
  ler(leitura, id) {
    const lido = gravado<ProjetoGravado>(leitura, PROJETO, id);
    if (!lido || lido.campos.deleted_at !== null) return null;
    const { name, description, archived, cover_scene, changed_at, changed_channel } = lido.campos;
    return {
      versao: lido.versao,
      campos: { name, description, archived, cover_scene },
      alteradoEm: instante(changed_at),
      canal: changed_channel,
    };
  },
  inserir(escrita, id, { versao, campos: novos, agora, canal }) {
    gravar<ProjetoGravado>(escrita, PROJETO, id, versao, {
      ...projetoNovo(novos as Parameters<typeof projetoNovo>[0]),
      created_at: agora,
      deleted_at: null,
      changed_at: agora,
      changed_channel: canal,
    });
  },
  atualizar(escrita, id, { versao, campos: novos, agora, canal }) {
    const mudanca = { ...novos, changed_at: agora, changed_channel: canal };
    mudar<ProjetoGravado>(escrita, PROJETO, id, versao, mudanca);
  },
  // Os vínculos ficam como estão: a leitura os ignora, e restaurar os traz de volta. Quem ligar a
  // tarefa a outro projeto nesse meio tempo troca o vínculo, e restaurar não o toma de volta.
  remover(escrita, id, { versao, agora }) {
    mudar<ProjetoGravado>(escrita, PROJETO, id, versao, { deleted_at: agora });
  },
};

/** Sem prazo: a excluída volta enquanto a pessoa não esvaziar. */
const projetoExcluido: EntidadeLocal = {
  ...entidadeDoProjeto,
  ler(leitura, id) {
    const lido = gravado<ProjetoGravado>(leitura, PROJETO, id);
    if (!lido) return null;
    return {
      versao: lido.versao,
      campos: { deleted: lido.campos.deleted_at !== null },
      alteradoEm: instante(lido.campos.changed_at),
      canal: lido.campos.changed_channel,
    };
  },
  atualizar(escrita, id, { versao, agora, canal }) {
    const mudanca = { deleted_at: null, changed_at: agora, changed_channel: canal };
    mudar<ProjetoGravado>(escrita, PROJETO, id, versao, mudanca);
  },
};

/**
 * O registro tem o identificador da tarefa e vale para toda tarefa visível, ligada ou não. Assim,
 * ligar a mesma tarefa a dois projetos a partir da mesma versão vira conflito no segundo.
 */
const vinculoComTarefa: EntidadeLocal = {
  tipo: DA_TAREFA,
  ler(leitura, tarefa, momento) {
    if (!tarefasVisiveis(leitura, momento).some((um) => um.id === tarefa)) return null;
    const lido = gravado<DaTarefaGravada>(leitura, DA_TAREFA, tarefa);
    const projeto = lido?.campos.project ?? null;
    return {
      versao: lido?.versao ?? 1,
      campos: { project: projeto !== null && aindaExiste(leitura, projeto) ? projeto : null },
      alteradoEm: lido ? instante(lido.campos.changed_at) : momento.agora,
      canal: lido?.campos.changed_channel ?? "mac",
    };
  },
  inserir() {
    throw new Error("O vínculo não se cria: ele existe com a tarefa.");
  },
  atualizar(escrita, tarefa, { versao, campos: novos, agora, canal }) {
    gravar<DaTarefaGravada>(escrita, DA_TAREFA, tarefa, versao, {
      project: novos.project as string | null,
      changed_at: agora,
      changed_channel: canal,
    });
  },
  remover: semExclusao,
};

const ligacao: EntidadeLocal = {
  tipo: VINCULO,
  ler(leitura, id) {
    const lido = gravado<VinculoGravado>(leitura, VINCULO, id);
    if (!lido || lido.campos.removed_at !== null) return null;
    return {
      versao: lido.versao,
      campos: {},
      alteradoEm: instante(lido.campos.changed_at),
      canal: lido.campos.changed_channel,
    };
  },
  inserir(escrita, id, { versao, campos: novos, agora, canal }) {
    const { project, kind, target } = novos as { project: string; kind: string; target: string };
    gravar<VinculoGravado>(escrita, VINCULO, id, versao, {
      project,
      kind,
      target,
      created_at: agora,
      removed_at: null,
      changed_at: agora,
      changed_channel: canal,
    });
  },
  atualizar() {
    throw new Error("O vínculo não se edita: ele se desliga e se refaz.");
  },
  // Só a ligação sai. O original não é tocado.
  remover(escrita, id, { versao, agora }) {
    mudar<VinculoGravado>(escrita, VINCULO, id, versao, { removed_at: agora });
  },
};

const ligacaoDesfeita: EntidadeLocal = {
  ...ligacao,
  ler(leitura, id) {
    const lido = gravado<VinculoGravado>(leitura, VINCULO, id);
    if (!lido) return null;
    return {
      versao: lido.versao,
      campos: { removed: lido.campos.removed_at !== null },
      alteradoEm: instante(lido.campos.changed_at),
      canal: lido.campos.changed_channel,
    };
  },
  atualizar(escrita, id, { versao, agora, canal }) {
    const mudanca = { removed_at: null, changed_at: agora, changed_channel: canal };
    mudar<VinculoGravado>(escrita, VINCULO, id, versao, mudanca);
  },
};

/** A ligação ativa que já ocupa o par. */
const ocupado = (leitura: LeituraDaArea, projeto: string, tipo: string, alvo: string) =>
  ligacoesAtivas(leitura).find(
    (um) => um.project_id === projeto && um.kind === tipo && um.target_id === alvo,
  );

const projetoAberto = (leitura: LeituraDaArea, id: string) =>
  aceitaVinculo(projetoGravado(leitura, id));

/** Se um curso novo pode usar este projeto: a mesma regra do serviço. */
export const projetoRecebeCursoNoApp = (leitura: LeituraDaArea, id: string) =>
  projetoAberto(leitura, id);

/** A ligação que outra área cria junto com o registro dela. Par já ligado fica como está. */
export function ligarAoProjetoNoApp(
  escrita: EscritaDaArea,
  { id, project, kind, target }: { id: string; project: string; kind: string; target: string },
  alteracao: Momento & { canal: Parameters<EntidadeLocal["inserir"]>[2]["canal"] },
) {
  if (ocupado(escrita, project, kind, target)) return;
  const campos = { project, kind, target };
  ligacao.inserir(escrita, id, { ...alteracao, versao: 1, campos });
}

/**
 * Apaga de verdade os projetos excluídos até a hora do pedido, com as ligações deles. As tarefas e
 * os registros ligados ficam. Os projetos saem primeiro: se o app fechar no meio, o que sobrou
 * aponta para um projeto que não existe, e o próximo esvaziar termina.
 */
function esvaziar(escrita: EscritaDaArea, { agora }: Momento) {
  const sai = ({ deleted_at }: ProjetoGravado) => deleted_at !== null && deleted_at <= agora;
  const projetos = escrita.registros(PROJETO);
  const ficam = new Set(
    projetos.filter((um) => !sai(campos<ProjetoGravado>(um))).map((um) => um.entity_id),
  );
  const orfao = (projeto: string | null) => projeto !== null && !ficam.has(projeto);
  const passos: (() => void)[] = [
    ...projetos
      .filter((um) => !ficam.has(um.entity_id))
      .map((um) => () => escrita.apagar(PROJETO, um.entity_id)),
    ...escrita
      .registros(VINCULO)
      .filter((um) => orfao(campos<VinculoGravado>(um).project))
      .map((um) => () => escrita.apagar(VINCULO, um.entity_id)),
    // A linha fica, sem projeto: é ela que guarda a versão do vínculo da tarefa.
    ...escrita
      .registros(DA_TAREFA)
      .filter((um) => orfao(campos<DaTarefaGravada>(um).project))
      .map((um) => () => {
        const version = um.version + 1;
        escrita.gravar({ ...um, version, fields: { ...um.fields, project: null } });
      }),
  ];
  for (const passo of passos.slice(0, LOTE_DO_ESVAZIAR)) passo();
  return passos.length > LOTE_DO_ESVAZIAR;
}

function reunir(vinculaveis: readonly TipoNoApp[]) {
  const tipos = new Map<string, TipoNoApp>();
  for (const um of vinculaveis) {
    const recusa = recusaDoTipoVinculavel(um.modulo, um.tipo, tipos.has(um.tipo));
    if (recusa) throw new Error(recusa);
    tipos.set(um.tipo, um);
  }
  return tipos;
}

/**
 * As consultas e os comandos que as telas de Projetos e de Tarefas usam. Precisa da área de Tarefas
 * ligada junto. Nada se apaga sozinho: só `esvaziarProjetosExcluidos`.
 */
export function montarAreaDeProjetos(
  vinculaveis: readonly TipoNoApp[],
  aulasPorProjeto?: AulasNoApp,
): AreaLocal {
  const tipos = reunir(vinculaveis);
  const editar = (
    formato: Validador<CamposDaArea>,
    entidade: EntidadeLocal = entidadeDoProjeto,
    mais: Partial<ComandoLocal> = {},
  ): ComandoLocal => ({ operacao: "editar", entidade, campos: formato, ...mais });
  /** O nome e a descrição do projeto não ficam no recibo. */
  const noProjeto = { sigilosos: ["name", "description"] };
  return {
    consultas: {
      ...consultasDasLinhas(aulasPorProjeto),
      projetosExcluidos: consultaDosExcluidos,
      ...consultasDosVinculos(tipos),
    },
    comandos: {
      criarProjeto: { operacao: "criar", entidade: entidadeDoProjeto, campos: novoProjeto },
      editarProjeto: editar(edicaoDeProjeto, entidadeDoProjeto, noProjeto),
      arquivarProjeto: editar(arquivamentoDeProjeto),
      desarquivarProjeto: editar(desarquivamentoDeProjeto),
      excluirProjeto: { operacao: "excluir", entidade: entidadeDoProjeto },
      restaurarProjeto: editar(restauracaoDeProjeto, projetoExcluido),
      vincularTarefa: editar(vinculoDaTarefa, vinculoComTarefa, {
        impedimento(leitura, _tarefa, { project }) {
          if (project === null || projetoAberto(leitura, project as string)) return null;
          return RECUSAS_DE_VINCULO.projeto;
        },
      }),
      vincularRegistro: {
        operacao: "criar",
        entidade: ligacao,
        campos: novoVinculo,
        impedimento(leitura, _id, pedido) {
          const { project, kind, target } = pedido as Record<"project" | "kind" | "target", string>;
          if (!projetoAberto(leitura, project)) return RECUSAS_DE_VINCULO.projeto;
          const lido = tipos.get(kind)?.ler(leitura, [target]).get(target);
          if (!lido || "indisponivel" in lido) return RECUSAS_DE_VINCULO.registro;
          return ocupado(leitura, project, kind, target) ? RECUSAS_DE_VINCULO.repetido : null;
        },
      },
      desvincularRegistro: { operacao: "excluir", entidade: ligacao },
      refazerVinculo: editar(refazimentoDeVinculo, ligacaoDesfeita, {
        impedimento(leitura, id) {
          const lido = gravado<VinculoGravado>(leitura, VINCULO, id)?.campos;
          if (!lido) return RECUSAS_DE_VINCULO.registro;
          if (!projetoAberto(leitura, lido.project)) return RECUSAS_DE_VINCULO.projeto;
          const outro = ocupado(leitura, lido.project, lido.kind, lido.target);
          return outro && outro.id !== id ? RECUSAS_DE_VINCULO.repetido : null;
        },
      }),
      esvaziarProjetosExcluidos: {
        operacao: "esvaziar",
        entidade: entidadeDoProjeto,
        esvaziar,
      },
    },
  };
}
