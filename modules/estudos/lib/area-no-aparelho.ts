/**
 * A área de Estudos no aparelho: as consultas e os comandos que a tela já usa, com as regras do
 * serviço. Curso, sessão, plano e ligação com hábito são registros da cópia; a sessão planejada é
 * um compromisso da Agenda própria, e não há Google.
 */
import {
  criarSessoesDeEstudoNoAparelho,
  haSessaoGravadaNoAparelho,
  horariosOcupadosNoAparelho,
  retirarSessoesDeEstudoNoAparelho,
  sessoesNaAgendaNoAparelho,
} from "@app/agenda/local";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, diaCivilDe, type Fuso, type Instante } from "@app/base/tempo";
import {
  type AulasNoApp,
  ligarAoProjetoNoApp,
  projetoRecebeCursoNoApp,
  type TipoNoApp,
} from "@app/projetos/local";
import type {
  AlteracaoDaArea,
  AreaLocal,
  ComandoJunto,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import { z } from "zod";
import {
  aceiteDoCurso,
  cursoPedido,
  edicaoDoCurso,
  estadoDoCurso,
  exclusaoDoCurso,
  restauracaoDoCurso,
  selecaoDeCurso,
  semEntrada,
} from "../contrato.ts";
import { ID_DA_PREFERENCIA_DE_ESTUDOS, pedidoAoHabito } from "../dominio.ts";
import {
  alvosDoCurso,
  aulasPorProjetoDosCursos,
  CADERNO_A_CONFERIR,
  type Curso,
  cadernoNaoConfere,
  compromissosDasSessoes,
  criacaoPermitida,
  cursoComAulaConcluida,
  edicaoDoProjeto,
  ehASessaoPlanejada,
  emOrdemDeHorario,
  estadoPersistido,
  ganhouProjeto,
  lerSessao,
  MATERIA_COM_PLANO,
  materiaEAulaExistem,
  materiaNoCurso,
  momentoDaConta,
  PLANO_A_CONFERIR,
  PLANO_SEM_MATERIA,
  PROJETO_INDISPONIVEL,
  planoComSessaoFixada,
  planoRegravado,
  preparoDoPlano,
  previaDoPedido,
  recusaDaProposta,
  resumoDaExclusao,
  SESSAO_INDISPONIVEL,
  type SessaoPlanejada,
  saemComORemovido,
  sessoesDoPlano,
  sessoesLivres,
  TRANSICOES,
  type Transicao,
  tarefaDaSessao,
  transicaoPermitida,
} from "./montagem.ts";
import {
  planoNaTela,
  type SessaoDoPlano,
  sessoesNaExclusaoDoCurso,
  sessoesOndeEstao,
} from "./plano.ts";
import {
  aceiteDoPlano,
  entradaDaPrevia,
  exclusaoDoPlano,
  fixacaoDaSessao,
  type Janela,
  type PlanoGuardado,
  pedidoDePrevia,
  planoGuardado,
  propostaDoPlano,
} from "./plano-contrato.ts";
import { sessaoEmTexto } from "./sessao-contrato.ts";

/** O que Estudos pede a quem cuida dos hábitos. Quem monta o app liga. */
export interface HabitosNoAparelho {
  /** Os que a pessoa pode escolher agora. */
  opcoes(leitura: LeituraDaArea): readonly { id: Id; nome: string }[];
  /** O hábito existe e não foi arquivado. */
  recebe(leitura: LeituraDaArea, habito: Id): boolean;
  contribuicaoDe(leitura: LeituraDaArea, referencia: Id): { habito: Id; dia: DiaCivil } | null;
  registrar(
    escrita: EscritaDaArea,
    contribuicao: { referencia: Id; habito: Id; dia: DiaCivil },
    momento: Momento,
  ): void;
  retirar(escrita: EscritaDaArea, referencia: Id): void;
}

const CURSO = "curso";
const SESSAO = "sessao_de_estudo";
const PLANO = "plano_de_estudos";
const LIGACAO = "habito_do_curso";
const PREFERENCIA = "preferencia_estudos";
const LOTE_DO_ESVAZIAR = 1_000;

interface Marcas {
  changed_at: Instante;
  changed_channel: string;
}
interface CursoGravado extends Marcas {
  state: string;
  deleted: boolean;
  created_at: Instante;
}
interface SessaoGravada extends Marcas {
  state: string;
  created_at: Instante;
}
type PlanoGravado = CursoGravado;
interface LigacaoGravada extends Marcas {
  habit_id: string | null;
}
interface PreferenciaGravada extends Marcas {
  selected: string | null;
}

type Linha<T> = T & { id: string; version: number };

const linhaDe = <T>({ entity_id, version, fields }: RegistroLocal) =>
  ({ ...fields, id: entity_id, version }) as unknown as Linha<T>;

function gravado<T>(leitura: LeituraDaArea, tipo: string, id: string): Linha<T> | undefined {
  const registro = leitura.registro(tipo, id);
  return registro && linhaDe<T>(registro);
}

const todos = <T>(leitura: LeituraDaArea, tipo: string): Linha<T>[] =>
  leitura
    .registros(tipo)
    .map((registro) => linhaDe<T>(registro))
    .sort((a, b) => a.id.localeCompare(b.id));

const gravar = (
  escrita: EscritaDaArea,
  type: string,
  entity_id: string,
  version: number,
  fields: object,
) => escrita.gravar({ type, entity_id, version, fields: fields as RegistroLocal["fields"] });

const marcas = ({ agora, canal }: Pick<AlteracaoDaArea, "agora" | "canal">): Marcas => ({
  changed_at: agora,
  changed_channel: canal,
});

/** A linha no formato do serviço. */
const naLinha = ({
  id,
  version,
  state,
  deleted,
  changed_at,
  changed_channel,
}: Linha<CursoGravado>) => ({ id, version, state, deleted, changed_at, changed_channel });

const estadoDe = (state: string): Curso => estadoDoCurso.parse(JSON.parse(state));

const cursoVivo = (leitura: LeituraDaArea, id: string) => {
  const curso = gravado<CursoGravado>(leitura, CURSO, id);
  return curso && !curso.deleted ? curso : undefined;
};

const cursosVivos = (leitura: LeituraDaArea) =>
  todos<CursoGravado>(leitura, CURSO).filter(({ deleted }) => !deleted);

const idsDe = (itens: readonly { id: string }[]) => itens.map(({ id }) => id as Id);

/** Os cursos que a busca do app olha: os que não estão excluídos. */
export const cursosParaBusca = (leitura: LeituraDaArea) =>
  cursosVivos(leitura).map(({ id, state, changed_at }) => ({
    id,
    titulo: estadoDe(state).name,
    texto: "",
    origem: null,
    mudadoEm: changed_at,
  }));

const lerPlano = (state: string) => planoGuardado.parse(JSON.parse(state));

const planosVivos = (leitura: LeituraDaArea) =>
  todos<PlanoGravado>(leitura, PLANO).filter(({ deleted }) => !deleted);

const planoVivo = (leitura: LeituraDaArea, id: string): PlanoGuardado | null => {
  const plano = gravado<PlanoGravado>(leitura, PLANO, id);
  return plano && !plano.deleted ? lerPlano(plano.state) : null;
};

const registradas = (leitura: LeituraDaArea) =>
  todos<SessaoGravada>(leitura, SESSAO).map(({ state }) => lerSessao(state));

function materiaDoCurso(
  leitura: LeituraDaArea,
  { course_id, subject_id }: Pick<Janela, "course_id" | "subject_id">,
) {
  const curso = cursoVivo(leitura, course_id);
  return curso ? materiaNoCurso(curso.state, subject_id) : null;
}

/** As sessões do plano no horário em que a Agenda as tem agora. */
const sessoesDeAgora = (leitura: LeituraDaArea, plano: PlanoGuardado, fuso: Fuso) =>
  sessoesOndeEstao(plano, sessoesNaAgendaNoAparelho(leitura, idsDe(plano.sessions), fuso));

function sessoesPlanejadas(leitura: LeituraDaArea, fuso: Fuso): SessaoPlanejada[] {
  return planosVivos(leitura)
    .flatMap(({ id, state }) => {
      const plano = lerPlano(state);
      const materia = materiaDoCurso(leitura, plano);
      return materia
        ? sessoesDoPlano(id, plano, materia, sessoesDeAgora(leitura, plano, fuso))
        : [];
    })
    .sort(emOrdemDeHorario);
}

/* Curso */

/** Só o curso: o caderno não é um tipo que Projetos do app saiba abrir. */
function ligarAoProjeto(
  escrita: EscritaDaArea,
  id: string,
  curso: Curso,
  alteracao: Momento & { canal: string },
) {
  for (const alvo of alvosDoCurso(id, curso))
    if (alvo.kind === "curso") ligarAoProjetoNoApp(escrita, { id, ...alvo }, alteracao);
}

/** Os planos do curso saem com as sessões por vir que não foram fixadas. */
function retirarPlanosDoCurso(
  escrita: EscritaDaArea,
  curso: string,
  alteracao: Momento & { canal: string },
) {
  const momento = momentoDaConta(alteracao.agora, alteracao.fuso);
  for (const linha of planosVivos(escrita)) {
    const plano = lerPlano(linha.state);
    if (plano.course_id !== curso) continue;
    const { saem } = sessoesNaExclusaoDoCurso(
      sessoesDeAgora(escrita, plano, alteracao.fuso),
      momento,
    );
    retirarSessoesDeEstudoNoAparelho(escrita, idsDe(saem), alteracao);
    gravar(escrita, PLANO, linha.id, linha.version + 1, {
      state: linha.state,
      deleted: true,
      created_at: linha.created_at,
      ...marcas(alteracao),
    });
  }
}

const entidadeDoCurso: EntidadeLocal = {
  tipo: CURSO,
  ler(leitura, id) {
    const curso = gravado<CursoGravado>(leitura, CURSO, id);
    return curso
      ? {
          versao: curso.version,
          campos: { state: curso.state, deleted: curso.deleted },
          alteradoEm: curso.changed_at,
          canal: curso.changed_channel,
        }
      : null;
  },
  inserir(escrita, id, alteracao) {
    const state = alteracao.campos.state as string;
    gravar(escrita, CURSO, id, alteracao.versao, {
      state,
      deleted: false,
      created_at: alteracao.agora,
      ...marcas(alteracao),
    });
    ligarAoProjeto(escrita, id, estadoDe(state), alteracao);
  },
  atualizar(escrita, id, alteracao) {
    const anterior = gravado<CursoGravado>(escrita, CURSO, id);
    if (!anterior) throw new Error("Curso ausente.");
    const novo = alteracao.campos.state as string | undefined;
    const deleted = (alteracao.campos.deleted as boolean | undefined) ?? anterior.deleted;
    gravar(escrita, CURSO, id, alteracao.versao, {
      state: novo ?? anterior.state,
      deleted,
      created_at: anterior.created_at,
      ...marcas(alteracao),
    });
    // O plano sai junto do curso; restaurar o curso não o traz de volta.
    if (deleted && !anterior.deleted) retirarPlanosDoCurso(escrita, id, alteracao);
    if (novo === undefined) return;
    const depois = estadoDe(novo);
    if (ganhouProjeto(estadoDe(anterior.state), depois))
      ligarAoProjeto(escrita, id, depois, alteracao);
  },
  remover() {
    throw new Error("Curso usa exclusão reversível.");
  },
};

function conferirProjeto(leitura: LeituraDaArea, id: string, state: string) {
  const { project_id } = estadoDe(state);
  if (!project_id) return null;
  if (!projetoRecebeCursoNoApp(leitura, project_id)) return PROJETO_INDISPONIVEL;
  const ocupado = cursosVivos(leitura).some(
    (curso) => curso.id !== id && estadoDe(curso.state).project_id === project_id,
  );
  return ocupado ? PROJETO_INDISPONIVEL : null;
}

const doCurso = { entidade: entidadeDoCurso, sigilosos: ["state", "notebook_name"] } as const;

/** O caderno novo é um arquivo de Notas: o app só o cria após a confirmação do curso. */
const aceitarCurso: ComandoLocal = {
  ...doCurso,
  operacao: "criar",
  campos: aceiteDoCurso,
  impedimento(leitura, id, campos) {
    const state = campos.state as string;
    if (cadernoNaoConfere(estadoDe(state), campos.notebook_name)) return CADERNO_A_CONFERIR;
    return conferirProjeto(leitura, id, state);
  },
};
const editarCurso: ComandoLocal = {
  ...doCurso,
  operacao: "editar",
  campos: edicaoDoCurso,
  semJuncao: true,
  impedimento(leitura, id, campos) {
    const anterior = cursoVivo(leitura, id);
    if (!anterior) return PROJETO_INDISPONIVEL;
    const state = campos.state as string;
    const mudanca = edicaoDoProjeto(estadoDe(anterior.state), estadoDe(state));
    if (mudanca === "recusada") return PROJETO_INDISPONIVEL;
    return mudanca === "sem_mudanca" ? null : conferirProjeto(leitura, id, state);
  },
};
const excluirCurso: ComandoLocal = {
  ...doCurso,
  operacao: "editar",
  campos: exclusaoDoCurso,
  semJuncao: true,
  impedimento: (leitura, id) => (cursoVivo(leitura, id) ? null : PROJETO_INDISPONIVEL),
};
const restaurarCurso: ComandoLocal = {
  ...doCurso,
  operacao: "editar",
  campos: restauracaoDoCurso,
  semJuncao: true,
  impedimento(leitura, id) {
    const anterior = gravado<CursoGravado>(leitura, CURSO, id);
    if (!anterior?.deleted) return PROJETO_INDISPONIVEL;
    return conferirProjeto(leitura, id, anterior.state);
  },
};

/**
 * Apaga de verdade os cursos excluídos até a hora do pedido, com os planos e a ligação com hábito
 * deles. As sessões, o que já contou no hábito e os compromissos ficam. Os cursos saem por último:
 * se o app fechar no meio, o próximo pedido ainda sabe de quem era o resto.
 */
function esvaziarCursos(escrita: EscritaDaArea, { agora }: Momento) {
  const saem = todos<CursoGravado>(escrita, CURSO).filter(
    ({ deleted, changed_at }) => deleted && changed_at <= agora,
  );
  const ids = new Set(saem.map(({ id }) => id));
  const planos = todos<PlanoGravado>(escrita, PLANO).filter(({ state }) =>
    ids.has(lerPlano(state).course_id),
  );
  const ligacoes = todos<LigacaoGravada>(escrita, LIGACAO).filter(({ id }) => ids.has(id));
  const de = (tipo: string, linhas: { id: string }[]) => linhas.map(({ id }) => ({ tipo, id }));
  const passos = [...de(PLANO, planos), ...de(LIGACAO, ligacoes), ...de(CURSO, saem)];
  for (const { tipo, id } of passos.slice(0, LOTE_DO_ESVAZIAR)) escrita.apagar(tipo, id);
  return passos.length > LOTE_DO_ESVAZIAR;
}

/* Preferência e ligação com hábito */

const entidadeDaPreferencia: EntidadeLocal = {
  tipo: PREFERENCIA,
  ler(leitura, id, { agora }) {
    if (id !== ID_DA_PREFERENCIA_DE_ESTUDOS) return null;
    const lida = gravado<PreferenciaGravada>(leitura, PREFERENCIA, id);
    return {
      versao: lida?.version ?? 1,
      campos: { selected: lida?.selected ?? null },
      alteradoEm: lida?.changed_at ?? agora,
      canal: lida?.changed_channel ?? "web",
    };
  },
  inserir() {
    throw new Error("A preferência inicial é virtual.");
  },
  atualizar(escrita, id, alteracao) {
    gravar(escrita, PREFERENCIA, id, alteracao.versao, {
      selected: alteracao.campos.selected,
      ...marcas(alteracao),
    });
  },
  remover() {
    throw new Error("A preferência sai com a conta.");
  },
};

const selecionarCurso: ComandoLocal = {
  operacao: "editar",
  entidade: entidadeDaPreferencia,
  campos: selecaoDeCurso,
  impedimento(leitura, _id, { selected }) {
    return selected === null || cursoVivo(leitura, selected as string)
      ? null
      : PROJETO_INDISPONIVEL;
  },
};

/** Curso sem linha responde desligado, na versão 1; curso excluído não responde. */
const entidadeDaLigacao: EntidadeLocal = {
  tipo: LIGACAO,
  ler(leitura, id, { agora }) {
    if (!cursoVivo(leitura, id)) return null;
    const lida = gravado<LigacaoGravada>(leitura, LIGACAO, id);
    return {
      versao: lida?.version ?? 1,
      campos: { habit_id: lida?.habit_id ?? null },
      alteradoEm: lida?.changed_at ?? agora,
      canal: lida?.changed_channel ?? "web",
    };
  },
  inserir() {
    throw new Error("A ligação inicial é virtual.");
  },
  atualizar(escrita, id, alteracao) {
    gravar(escrita, LIGACAO, id, alteracao.versao, {
      habit_id: alteracao.campos.habit_id,
      ...marcas(alteracao),
    });
  },
  remover() {
    throw new Error("A ligação sai com a conta.");
  },
};

const ligarAoHabito = (habitos: HabitosNoAparelho): ComandoLocal => ({
  operacao: "editar",
  entidade: entidadeDaLigacao,
  campos: z.strictObject({ habit_id: z.uuid().nullable() }),
  impedimento(leitura, _id, { habit_id }) {
    if (habit_id === null || habitos.recebe(leitura, habit_id as Id)) return null;
    return {
      code: "habito_indisponivel",
      message: "Este hábito não está disponível para receber o estudo.",
    };
  },
});

/* Sessão */

/** A sessão e a contribuição no hábito entram na mesma transação (ADR 0133). */
function levarAoHabito(
  escrita: EscritaDaArea,
  habitos: HabitosNoAparelho,
  { sessao, state, concluindo }: { sessao: Id; state: string; concluindo: boolean },
  momento: Momento,
) {
  const { status, day, course_id } = lerSessao(state);
  if (status === "andando" || status === "pausada") return;
  const ligacao = cursoVivo(escrita, course_id)
    ? gravado<LigacaoGravada>(escrita, LIGACAO, course_id)
    : undefined;
  const pedido = pedidoAoHabito({
    situacao: status,
    dia: diaCivil(day),
    concluindo,
    atual: habitos.contribuicaoDe(escrita, sessao),
    ligado: ligacao?.habit_id ?? null,
  });
  if (!pedido) return;
  if (pedido.acao === "retirar") habitos.retirar(escrita, sessao);
  else
    habitos.registrar(
      escrita,
      { referencia: sessao, habito: pedido.habito as Id, dia: pedido.dia },
      momento,
    );
}

function entidadeDaSessao(habitos: HabitosNoAparelho): EntidadeLocal {
  const guardar = (
    escrita: EscritaDaArea,
    id: string,
    alteracao: AlteracaoDaArea,
    anterior: Linha<SessaoGravada> | null,
  ) => {
    const { agora, fuso, versao, campos } = alteracao;
    const state = estadoPersistido(campos.state as string, anterior?.state ?? null, agora);
    gravar(escrita, SESSAO, id, versao, {
      state,
      created_at: anterior?.created_at ?? agora,
      ...marcas(alteracao),
    });
    const antes = anterior && lerSessao(anterior.state).status;
    const concluindo =
      lerSessao(state).status === "concluida" &&
      (antes === null || antes === "andando" || antes === "pausada");
    levarAoHabito(escrita, habitos, { sessao: id as Id, state, concluindo }, { agora, fuso });
  };
  return {
    tipo: SESSAO,
    ler(leitura, id) {
      const lida = gravado<SessaoGravada>(leitura, SESSAO, id);
      return lida
        ? {
            versao: lida.version,
            campos: { state: lida.state },
            alteradoEm: lida.changed_at,
            canal: lida.changed_channel,
          }
        : null;
    },
    inserir: (escrita, id, alteracao) => guardar(escrita, id, alteracao, null),
    atualizar(escrita, id, alteracao) {
      const anterior = gravado<SessaoGravada>(escrita, SESSAO, id);
      if (!anterior) throw new Error("Sessão ausente.");
      guardar(escrita, id, alteracao, anterior);
    },
    remover() {
      throw new Error("O registro usa desfazer reversível.");
    },
  };
}

/** A aula muda pelo mesmo comando e na mesma transação da sessão. */
function concluirAula(leitura: LeituraDaArea, state: string): ComandoJunto[] {
  const estado = lerSessao(state);
  if (!estado.complete_lesson || !estado.lesson_id) return [];
  const curso = cursoVivo(leitura, estado.course_id);
  if (!curso) throw new Error("Curso ausente.");
  const proximo = cursoComAulaConcluida(curso.state, estado);
  if (proximo === null) return [];
  return [
    {
      command: "editarCurso",
      entity_id: estado.course_id,
      observed_version: curso.version,
      changes: { state: { seen: curso.state, next: proximo } },
    },
  ];
}

function comandosDasSessoes(habitos: HabitosNoAparelho): Record<string, ComandoLocal> {
  const base = {
    entidade: entidadeDaSessao(habitos),
    campos: sessaoEmTexto,
    sigilosos: ["state"],
  } as const;
  const criar = (status: "andando" | "concluida"): ComandoLocal => ({
    ...base,
    operacao: "criar",
    junto: (leitura, _id, campos) => concluirAula(leitura, campos.state as string),
    impedimento(leitura, _id, campos, { fuso }) {
      const estado = lerSessao(campos.state as string);
      if (!criacaoPermitida(estado, status)) return SESSAO_INDISPONIVEL;
      const curso = cursoVivo(leitura, estado.course_id);
      if (!curso || !materiaEAulaExistem(estadoDe(curso.state), estado)) return SESSAO_INDISPONIVEL;
      if (!estado.planned_id) return null;
      return sessoesPlanejadas(leitura, fuso).some((uma) => ehASessaoPlanejada(uma, estado))
        ? null
        : SESSAO_INDISPONIVEL;
    },
  });
  const mudar = (transicao: Transicao): ComandoLocal => ({
    ...base,
    operacao: "editar",
    semJuncao: true,
    junto: (leitura, _id, campos) =>
      transicao.destino === "concluida" ? concluirAula(leitura, campos.state as string) : [],
    impedimento(leitura, id, campos) {
      const anterior = gravado<SessaoGravada>(leitura, SESSAO, id);
      if (!anterior) return SESSAO_INDISPONIVEL;
      const depois = lerSessao(campos.state as string);
      return transicaoPermitida(lerSessao(anterior.state), depois, transicao)
        ? null
        : SESSAO_INDISPONIVEL;
    },
  });
  // A captura grava a sessão junto dela, e quem grava junto não leva outro comando: sem aula.
  const registrar = criar("concluida");
  const { junto: _, ...semAula } = registrar;
  return {
    iniciarSessaoEstudo: criar("andando"),
    registrarSessaoEstudo: registrar,
    registrarSessaoDaCaptura: {
      ...semAula,
      impedimento: (leitura, id, campos, momento) =>
        lerSessao(campos.state as string).complete_lesson
          ? SESSAO_INDISPONIVEL
          : (registrar.impedimento?.(leitura, id, campos, momento) ?? null),
    },
    pausarSessaoEstudo: mudar(TRANSICOES.pausarSessaoEstudo),
    retomarSessaoEstudo: mudar(TRANSICOES.retomarSessaoEstudo),
    encerrarSessaoEstudo: mudar(TRANSICOES.encerrarSessaoEstudo),
    corrigirSessaoEstudo: mudar(TRANSICOES.corrigirSessaoEstudo),
    desfazerSessaoEstudo: mudar(TRANSICOES.desfazerSessaoEstudo),
  };
}

/* Plano */

/** O que a distribuição precisa, com os horários que a Agenda já tem tomados. */
function reunir(
  leitura: LeituraDaArea,
  janela: Janela,
  plano: PlanoGuardado | null,
  planoId: string | null,
  momento: Momento,
) {
  const materia = materiaDoCurso(leitura, janela);
  if (!materia) return null;
  const preparo = preparoDoPlano({
    janela,
    materia,
    momento: momentoDaConta(momento.agora, momento.fuso),
    existentes: plano ? sessoesDeAgora(leitura, plano, momento.fuso) : [],
    sessoes: registradas(leitura),
    planoId,
  });
  const ocupados = preparo.leAgenda
    ? horariosOcupadosNoAparelho(
        leitura,
        preparo.momento.hoje,
        preparo.prova,
        momento,
        new Set(preparo.retiradas.map(({ id }) => id)),
      )
    : [];
  return { ...preparo, pedido: preparo.pedido(ocupados) };
}

function conferirProposta(
  leitura: LeituraDaArea,
  state: string,
  plano: PlanoGuardado | null,
  planoId: string | null,
  momento: Momento,
) {
  const { sessions, ...janela } = propostaDoPlano.parse(JSON.parse(state));
  if (haSessaoGravadaNoAparelho(leitura, idsDe(sessions))) return PLANO_A_CONFERIR;
  const reunido = reunir(leitura, janela, plano, planoId, momento);
  return reunido ? recusaDaProposta(sessions, reunido) : PLANO_SEM_MATERIA;
}

/** Troca o que está por vir e não está fixado pelas sessões aceitas. */
function regravar(
  escrita: EscritaDaArea,
  anterior: PlanoGuardado,
  state: string,
  planoId: string,
  alteracao: Momento & { canal: string },
) {
  const { sessions, ...janela } = propostaDoPlano.parse(JSON.parse(state));
  const reunido = reunir(escrita, janela, anterior, planoId, alteracao);
  if (!reunido) throw new Error("Matéria ausente.");
  retirarSessoesDeEstudoNoAparelho(escrita, idsDe(reunido.retiradas), alteracao);
  criarSessoesDeEstudoNoAparelho(
    escrita,
    compromissosDasSessoes(sessions, reunido.materia),
    alteracao,
  );
  return planoRegravado(janela, anterior, reunido, sessions);
}

function retirarOPlano(
  escrita: EscritaDaArea,
  plano: PlanoGuardado,
  alteracao: Momento & { canal: string },
) {
  const saem = saemComORemovido(
    sessoesDeAgora(escrita, plano, alteracao.fuso),
    momentoDaConta(alteracao.agora, alteracao.fuso),
    materiaDoCurso(escrita, plano),
    registradas(escrita),
  );
  retirarSessoesDeEstudoNoAparelho(escrita, idsDe(saem), alteracao);
}

const entidadeDoPlano: EntidadeLocal = {
  tipo: PLANO,
  ler(leitura, id) {
    const plano = gravado<PlanoGravado>(leitura, PLANO, id);
    return plano
      ? {
          versao: plano.version,
          campos: { state: plano.state, deleted: plano.deleted },
          alteradoEm: plano.changed_at,
          canal: plano.changed_channel,
        }
      : null;
  },
  inserir(escrita, id, alteracao) {
    const { sessions, ...janela } = propostaDoPlano.parse(
      JSON.parse(alteracao.campos.state as string),
    );
    const materia = materiaDoCurso(escrita, janela);
    if (!materia) throw new Error("Matéria ausente.");
    gravar(escrita, PLANO, id, alteracao.versao, {
      state: JSON.stringify({ ...janela, sessions: sessoesLivres(sessions) }),
      deleted: false,
      created_at: alteracao.agora,
      ...marcas(alteracao),
    });
    criarSessoesDeEstudoNoAparelho(escrita, compromissosDasSessoes(sessions, materia), alteracao);
  },
  atualizar(escrita, id, alteracao) {
    const linha = gravado<PlanoGravado>(escrita, PLANO, id);
    const anterior = planoVivo(escrita, id);
    if (!linha || !anterior) throw new Error("Plano ausente.");
    const { campos } = alteracao;
    let state: PlanoGuardado = anterior;
    const deleted = campos.deleted === true;
    if (deleted) retirarOPlano(escrita, anterior, alteracao);
    else if (typeof campos.state === "string")
      state = regravar(escrita, anterior, campos.state, id, alteracao);
    else state = planoComSessaoFixada(anterior, campos.session_id, campos.fixed === true);
    gravar(escrita, PLANO, id, alteracao.versao, {
      state: JSON.stringify(state),
      deleted,
      created_at: linha.created_at,
      ...marcas(alteracao),
    });
  },
  remover() {
    throw new Error("Plano usa exclusão marcada.");
  },
};

const doPlano = { entidade: entidadeDoPlano, sigilosos: ["state"] } as const;

const aceitarPlano: ComandoLocal = {
  ...doPlano,
  operacao: "criar",
  campos: aceiteDoPlano,
  impedimento(leitura, _id, campos, momento) {
    const state = campos.state as string;
    const { subject_id } = propostaDoPlano.parse(JSON.parse(state));
    if (planosVivos(leitura).some((plano) => lerPlano(plano.state).subject_id === subject_id))
      return MATERIA_COM_PLANO;
    return conferirProposta(leitura, state, null, null, momento);
  },
};
const replanejarPlano: ComandoLocal = {
  ...doPlano,
  operacao: "editar",
  campos: aceiteDoPlano,
  semJuncao: true,
  impedimento(leitura, id, campos, momento) {
    const anterior = planoVivo(leitura, id);
    if (!anterior) return PLANO_SEM_MATERIA;
    const state = campos.state as string;
    if (propostaDoPlano.parse(JSON.parse(state)).subject_id !== anterior.subject_id)
      return PLANO_A_CONFERIR;
    return conferirProposta(leitura, state, anterior, id, momento);
  },
};
const fixarSessao: ComandoLocal = {
  ...doPlano,
  operacao: "editar",
  campos: fixacaoDaSessao,
  semJuncao: true,
  impedimento(leitura, id, campos) {
    const plano = planoVivo(leitura, id);
    return plano?.sessions.some((sessao) => sessao.id === campos.session_id)
      ? null
      : PLANO_SEM_MATERIA;
  },
};
const excluirPlano: ComandoLocal = {
  ...doPlano,
  operacao: "editar",
  campos: exclusaoDoPlano,
  semJuncao: true,
  impedimento: (leitura, id) => (planoVivo(leitura, id) ? null : PLANO_SEM_MATERIA),
};

/* Consultas */

/** Uma consulta cuja resposta fica pronta ainda dentro da transação. */
const consulta = <Entrada>(
  entrada: ConsultaLocal<Entrada>["entrada"],
  carregar: ConsultaLocal<Entrada>["carregar"],
): ConsultaLocal => ({ entrada, carregar, montar: (lido) => lido }) as ConsultaLocal;

function consultas(habitos: HabitosNoAparelho): Record<string, ConsultaLocal> {
  return {
    preferenciaDeEstudos: consulta(semEntrada, (leitura) => {
      const lida = gravado<PreferenciaGravada>(leitura, PREFERENCIA, ID_DA_PREFERENCIA_DE_ESTUDOS);
      return { version: lida?.version ?? 1, selected: lida?.selected ?? null };
    }),
    cursos: consulta(semEntrada, (leitura) => ({ items: cursosVivos(leitura).map(naLinha) })),
    cursosExcluidos: consulta(semEntrada, (leitura) => ({
      items: todos<CursoGravado>(leitura, CURSO)
        .filter(({ deleted }) => deleted)
        .map(naLinha),
    })),
    curso: consulta(cursoPedido, (leitura, { id }) => {
      const curso = cursoVivo(leitura, id);
      return curso ? naLinha(curso) : null;
    }),
    ligacoesDeHabito: consulta(semEntrada, (leitura) => ({
      items: todos<LigacaoGravada>(leitura, LIGACAO).map(({ id, version, habit_id }) => ({
        id,
        version,
        habit_id,
      })),
    })),
    habitosParaEstudos: consulta(semEntrada, (leitura) => ({ items: habitos.opcoes(leitura) })),
    sessoesDeEstudo: consulta(semEntrada, (leitura) => ({
      items: todos<SessaoGravada>(leitura, SESSAO).map(({ id, version, state }) => ({
        id,
        version,
        state,
      })),
    })),
    planos: consulta(semEntrada, (leitura) => ({ items: planosVivos(leitura).map(naLinha) })),
    planoDeEstudos: consulta(cursoPedido, (leitura, { id }, { fuso }) => {
      const linha = gravado<PlanoGravado>(leitura, PLANO, id);
      if (!linha || linha.deleted) return null;
      const plano = lerPlano(linha.state);
      return planoNaTela(linha.version, plano, sessoesDeAgora(leitura, plano, fuso));
    }),
    planoNaExclusaoDoCurso: consulta(cursoPedido, (leitura, { id }, { agora, fuso }) => {
      const sessoes: SessaoDoPlano[][] = planosVivos(leitura)
        .map(({ state }) => lerPlano(state))
        .filter(({ course_id }) => course_id === id)
        .map((plano) => sessoesDeAgora(leitura, plano, fuso));
      return resumoDaExclusao(sessoes, momentoDaConta(agora, fuso));
    }),
    previaDoPlano: consulta(entradaDaPrevia, (leitura, { pedido }, momento) => {
      const { plan_id, ...janela } = pedidoDePrevia.parse(JSON.parse(pedido));
      const plano = plan_id ? planoVivo(leitura, plan_id) : null;
      if (plan_id && plano?.subject_id !== janela.subject_id) return null;
      const reunido = reunir(leitura, janela, plano, plan_id, momento);
      return reunido && previaDoPedido(reunido, plano);
    }),
  };
}

/** As consultas e os comandos que a tela de Estudos usa. Nada se apaga sozinho. */
export function montarAreaDeEstudos({ habitos }: { habitos: HabitosNoAparelho }): AreaLocal {
  return {
    consultas: consultas(habitos),
    comandos: {
      aceitarCurso,
      editarCurso,
      excluirCurso,
      restaurarCurso,
      esvaziarCursosExcluidos: {
        operacao: "esvaziar",
        entidade: entidadeDoCurso,
        esvaziar: esvaziarCursos,
      },
      selecionarCurso,
      ligarEstudoAoHabito: ligarAoHabito(habitos),
      ...comandosDasSessoes(habitos),
      aceitarPlano,
      replanejarPlano,
      fixarSessao,
      excluirPlano,
    },
  };
}

/* O que as outras áreas leem de Estudos. Quem monta o app liga. */

/** As aulas dos cursos ligados, para o progresso do projeto. */
export const aulasPorProjetoNoApp: AulasNoApp = (leitura) =>
  aulasPorProjetoDosCursos(cursosVivos(leitura).map(({ state }) => estadoDe(state)));

/** Projetos abre e escolhe cursos por aqui; o excluído aparece como excluído. */
export const cursoVinculavelNoApp: TipoNoApp = {
  modulo: "estudos",
  tipo: "curso",
  titulo: "Cursos",
  icone: "capelo",
  ler(leitura, alvos) {
    return new Map(
      alvos.flatMap((id) => {
        const curso = cursoVivo(leitura, id);
        if (!curso) return [];
        const titulo = estadoDe(curso.state).name;
        return [[id, { titulo, situacao: null, destino: `/estudos?curso=${id}` }] as const];
      }),
    );
  },
  listar(leitura, limite) {
    return cursosVivos(leitura)
      .sort((a, b) => b.changed_at.localeCompare(a.changed_at) || a.id.localeCompare(b.id))
      .slice(0, limite)
      .map(({ id, state }) => ({ id, titulo: estadoDe(state).name, situacao: null }));
  },
};

/** O nome das sessões que ainda valem, como quem aponta para uma o mostra. */
export function titulosDasSessoesNoApp(
  leitura: LeituraDaArea,
  ids: readonly string[],
): ReadonlyMap<string, string> {
  const pedidas = new Set(ids);
  return new Map(
    todos<SessaoGravada>(leitura, SESSAO)
      .filter(({ id, state }) => pedidas.has(id) && lerSessao(state).status !== "desfeita")
      .map(({ id }) => [id, "Sessão de estudo"] as const),
  );
}

/**
 * As sessões planejadas até hoje, como as tarefas que o Painel e o Seu dia mostram. O formato é o
 * que Tarefas pede a uma origem; Estudos não a importa.
 */
export const origemDeEstudosNoApp = {
  id: "estudos",
  nome: "Estudos",
  listar(leitura: LeituraDaArea, { agora, fuso }: Momento) {
    const hoje = diaCivilDe(agora, fuso);
    const registros = todos<SessaoGravada>(leitura, SESSAO).map(({ state, changed_at }) => ({
      estado: lerSessao(state),
      changed_at,
    }));
    return sessoesPlanejadas(leitura, fuso)
      .filter(({ data }) => data <= hoje)
      .flatMap((planejada) => tarefaDaSessao(planejada, registros, hoje, fuso) ?? []);
  },
};
