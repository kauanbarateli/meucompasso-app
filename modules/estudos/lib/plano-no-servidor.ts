/**
 * O plano no serviço: a prévia, o aceite, o replanejamento, a fixação e a remoção. As sessões são
 * compromissos da Agenda (ADR 0124); aqui fica o que cada uma cobre.
 */
import {
  criarSessoesDeEstudo,
  haSessaoGravada,
  horariosOcupados,
  retirarSessoesDeEstudo,
  sessoesNaAgenda,
} from "@app/agenda/servidor";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  anotarNoDiario,
  type Canal,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  type Entidade,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  compromissosDasSessoes,
  emOrdemDeHorario,
  lerSessao,
  MATERIA_COM_PLANO,
  type MateriaDoPlano,
  materiaNoCurso,
  momentoDaConta,
  PLANO_A_CONFERIR,
  PLANO_SEM_MATERIA,
  planoComSessaoFixada,
  planoRegravado,
  preparoDoPlano,
  previaDoPedido,
  recusaDaProposta,
  resumoDaExclusao,
  type SessaoPlanejada,
  saemComORemovido,
  sessoesDoPlano,
  sessoesLivres,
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
import { sessoesDaConta } from "./sessao-leitura.ts";

type Linha = {
  id: string;
  version: number;
  state: string;
  deleted: boolean;
  changed_at: Date;
  changed_channel: Canal;
};
async function linha({ banco, titular }: Contexto, id: string) {
  return (
    await sql<Linha>`SELECT id, version, state, deleted, changed_at, changed_channel
      FROM study_plans WHERE owner_id = ${titular} AND id = ${id}`.execute(banco)
  ).rows[0];
}
export const linhasVivas = async ({ banco, titular }: Contexto) =>
  (
    await sql<Linha>`SELECT id, version, state, deleted, changed_at, changed_channel
      FROM study_plans WHERE owner_id = ${titular} AND NOT deleted ORDER BY id`.execute(banco)
  ).rows;

const ler = (state: string) => planoGuardado.parse(JSON.parse(state));

async function planoVivo(contexto: Contexto, id: string) {
  const lido = await linha(contexto, id);
  return lido && !lido.deleted ? ler(lido.state) : null;
}

async function materiaDoCurso(
  { banco, titular }: Contexto,
  { course_id, subject_id }: Pick<Janela, "course_id" | "subject_id">,
): Promise<MateriaDoPlano | null> {
  const [curso] = (
    await sql<{ state: string }>`SELECT state FROM study_courses
      WHERE owner_id = ${titular} AND id = ${course_id} AND NOT deleted`.execute(banco)
  ).rows;
  return curso ? materiaNoCurso(curso.state, subject_id) : null;
}

const momentoDe = ({ agora, fuso }: Contexto) => momentoDaConta(agora, fuso);

/** As sessões do plano que ainda estão na agenda, no horário em que estão agora. */
async function sessoesDeAgora(contexto: Contexto, plano: PlanoGuardado) {
  const ids = plano.sessions.map(({ id }) => id as Id);
  return sessoesOndeEstao(plano, await sessoesNaAgenda(contexto, ids));
}

/**
 * Porta para o registro de sessões (MC15-03): o que os planos vivos ainda têm na agenda, no
 * horário de agora, com o nome que a pessoa vê. Em ordem de dia e hora.
 */
export async function sessoesPlanejadas(contexto: Contexto, vivos?: readonly Linha[]) {
  const planejadas: SessaoPlanejada[] = [];
  for (const { id: planoId, state } of vivos ?? (await linhasVivas(contexto))) {
    const plano = ler(state);
    const materia = await materiaDoCurso(contexto, plano);
    if (!materia) continue;
    const noRelogio = await sessoesDeAgora(contexto, plano);
    planejadas.push(...sessoesDoPlano(planoId, plano, materia, noRelogio));
  }
  return planejadas.sort(emOrdemDeHorario);
}

const registradas = async (contexto: Contexto) =>
  (await sessoesDaConta(contexto)).map(({ state }) => lerSessao(state));

/** O pedido à regra, com a agenda e o curso de agora. Nulo quando a matéria já não existe. */
async function reunir(
  contexto: Contexto,
  janela: Janela,
  plano: PlanoGuardado | null,
  planoId: string | null = null,
) {
  const materia = await materiaDoCurso(contexto, janela);
  if (!materia) return null;
  const preparo = preparoDoPlano({
    janela,
    materia,
    momento: momentoDe(contexto),
    existentes: plano ? await sessoesDeAgora(contexto, plano) : [],
    sessoes: await registradas(contexto),
    planoId,
  });
  const ocupados = preparo.leAgenda
    ? await horariosOcupados(
        contexto,
        preparo.momento.hoje,
        preparo.prova,
        new Set(preparo.retiradas.map(({ id }) => id)),
      )
    : [];
  return { ...preparo, pedido: preparo.pedido(ocupados) };
}

/** O que a tela mostra antes de qualquer coisa entrar na agenda. */
async function previa(contexto: Contexto, entrada: z.infer<typeof pedidoDePrevia>) {
  const { plan_id, ...janela } = entrada;
  const plano = plan_id ? await planoVivo(contexto, plan_id) : null;
  if (plan_id && plano?.subject_id !== janela.subject_id) return null;
  const reunido = await reunir(contexto, janela, plano, plan_id);
  return reunido && previaDoPedido(reunido, plano);
}

async function conferirProposta(
  contexto: Contexto,
  state: string,
  plano: PlanoGuardado | null,
  planoId: string | null = null,
) {
  const proposta = propostaDoPlano.parse(JSON.parse(state));
  const { sessions, ...janela } = proposta;
  if (
    await haSessaoGravada(
      contexto,
      sessions.map(({ id }) => id as Id),
    )
  )
    return PLANO_A_CONFERIR;
  const reunido = await reunir(contexto, janela, plano, planoId);
  return reunido ? recusaDaProposta(sessions, reunido) : PLANO_SEM_MATERIA;
}

/** Troca o que está por vir e não está fixado pelas sessões aceitas. */
async function regravar(
  contexto: Contexto,
  anterior: PlanoGuardado,
  state: string,
  canal: Canal,
  planoId: string,
) {
  const { sessions, ...janela } = propostaDoPlano.parse(JSON.parse(state));
  const reunido = await reunir(contexto, janela, anterior, planoId);
  if (!reunido) throw new Error("Matéria ausente.");
  await retirarSessoesDeEstudo(
    contexto,
    reunido.retiradas.map(({ id }) => id as Id),
    canal,
  );
  await criarSessoesDeEstudo(contexto, compromissosDasSessoes(sessions, reunido.materia), canal);
  return planoRegravado(janela, anterior, reunido, sessions);
}

async function retirarOPlano(contexto: Contexto, plano: PlanoGuardado, canal: Canal) {
  const saem = saemComORemovido(
    await sessoesDeAgora(contexto, plano),
    momentoDe(contexto),
    await materiaDoCurso(contexto, plano),
    await registradas(contexto),
  );
  await retirarSessoesDeEstudo(
    contexto,
    saem.map(({ id }) => id as Id),
    canal,
  );
}

const planosDoCurso = async (contexto: Contexto, curso: string) =>
  (await linhasVivas(contexto))
    .map((lido) => ({ ...lido, plano: ler(lido.state) }))
    .filter(({ plano }) => plano.course_id === curso);

/**
 * Para quem exclui o curso chamar na mesma transação: os planos dele saem, com as sessões por vir
 * que não foram fixadas. As fixadas e as passadas ficam na agenda.
 */
export async function retirarPlanosDoCurso(contexto: Contexto, curso: string, canal: Canal) {
  const planosDele = await planosDoCurso(contexto, curso);
  if (!planosDele.length) return;
  await travarContadorDeMudancas(contexto);
  const momento = momentoDe(contexto);
  for (const { id, version, plano } of planosDele) {
    const { saem } = sessoesNaExclusaoDoCurso(await sessoesDeAgora(contexto, plano), momento);
    await retirarSessoesDeEstudo(
      contexto,
      saem.map((sessao) => sessao.id as Id),
      canal,
    );
    await sql`UPDATE study_plans SET version = ${version + 1}, deleted = true,
      changed_at = ${contexto.agora}, changed_channel = ${canal}
      WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
    await anotarNoDiario(contexto, [{ tipo: entidade.tipo, id: id as Id, versao: version + 1 }]);
  }
}

const entidade: Entidade = {
  tipo: "plano_de_estudos",
  async ler(contexto, id) {
    const lido = await linha(contexto, id);
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { state: lido.state, deleted: lido.deleted },
      alteradoEm: instante(new Date(lido.changed_at).toISOString()),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { campos, agora, versao, canal }) {
    const { sessions, ...janela } = propostaDoPlano.parse(JSON.parse(campos.state as string));
    const materia = await materiaDoCurso(contexto, janela);
    if (!materia) throw new Error("Matéria ausente.");
    const state = JSON.stringify({ ...janela, sessions: sessoesLivres(sessions) });
    await sql`INSERT INTO study_plans
      (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${versao}, ${state}, false, ${agora}, ${agora}, ${canal})`.execute(
      contexto.banco,
    );
    await criarSessoesDeEstudo(contexto, compromissosDasSessoes(sessions, materia), canal);
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    const anterior = await planoVivo(contexto, id);
    if (!anterior) throw new Error("Plano ausente.");
    let state: PlanoGuardado = anterior;
    const deleted = campos.deleted === true;
    if (deleted) await retirarOPlano(contexto, anterior, canal);
    else if (typeof campos.state === "string")
      state = await regravar(contexto, anterior, campos.state, canal, id);
    else state = planoComSessaoFixada(anterior, campos.session_id, campos.fixed === true);
    await sql`UPDATE study_plans SET version = ${versao}, state = ${JSON.stringify(state)},
      deleted = ${deleted}, changed_at = ${agora}, changed_channel = ${canal}
      WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
  },
  async remover() {
    throw new Error("Plano usa exclusão marcada.");
  },
};

const reservado = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  entidade,
  sigilosos: ["state"],
} as const;

const aceitarPlano: ComandoComImpedimento = {
  ...reservado,
  operacao: "criar",
  campos: aceiteDoPlano,
  acaoUtil: true,
  async impedimento(contexto, _id, campos) {
    const state = campos.state as string;
    const { subject_id } = propostaDoPlano.parse(JSON.parse(state));
    if ((await linhasVivas(contexto)).some((plano) => ler(plano.state).subject_id === subject_id))
      return MATERIA_COM_PLANO;
    return conferirProposta(contexto, state, null);
  },
};
const replanejarPlano: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: aceiteDoPlano,
  acaoUtil: true,
  semJuncao: true,
  async impedimento(contexto, id, campos) {
    const anterior = await planoVivo(contexto, id);
    if (!anterior) return PLANO_SEM_MATERIA;
    const state = campos.state as string;
    if (propostaDoPlano.parse(JSON.parse(state)).subject_id !== anterior.subject_id)
      return PLANO_A_CONFERIR;
    return conferirProposta(contexto, state, anterior, id);
  },
};
const fixarSessao: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: fixacaoDaSessao,
  semJuncao: true,
  async impedimento(contexto, id, campos) {
    const plano = await planoVivo(contexto, id);
    return plano?.sessions.some((sessao) => sessao.id === campos.session_id)
      ? null
      : PLANO_SEM_MATERIA;
  },
};
const excluirPlano: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: exclusaoDoPlano,
  semJuncao: true,
  async impedimento(contexto, id) {
    return (await planoVivo(contexto, id)) ? null : PLANO_SEM_MATERIA;
  },
};

export const comandosDoPlano = { aceitarPlano, replanejarPlano, fixarSessao, excluirPlano };

const daConta = { soNoAplicativo: true, capacidadeDoAplicativo: "conta.ler" } as const;
const previaDoPlano: Consulta<{ pedido: string }, Awaited<ReturnType<typeof previa>>> = {
  ...daConta,
  entradaNoCorpo: true,
  entrada: entradaDaPrevia,
  carregar: (contexto, { pedido }) => previa(contexto, pedidoDePrevia.parse(JSON.parse(pedido))),
  montar: (lido) => lido,
};
const planos: Consulta<Record<string, never>, Linha[]> = {
  ...daConta,
  entrada: z.strictObject({}),
  carregar: (contexto) => linhasVivas(contexto),
  montar: (items) => ({ items }),
};
/** O plano com o horário que cada sessão tem agora na agenda. */
const planoDeEstudos: Consulta<
  { id: string },
  { version: number; plano: PlanoGuardado; sessoes: SessaoDoPlano[] } | null
> = {
  ...daConta,
  entrada: z.strictObject({ id: z.uuid() }),
  async carregar(contexto, { id }) {
    const lido = await linha(contexto, id);
    if (!lido || lido.deleted) return null;
    const plano = ler(lido.state);
    return { version: lido.version, plano, sessoes: await sessoesDeAgora(contexto, plano) };
  },
  montar: (lido) => lido && planoNaTela(lido.version, lido.plano, lido.sessoes),
};

/** Para a confirmação de excluir o curso: quantas sessões saem e quais fixadas ficam. */
const planoNaExclusaoDoCurso: Consulta<{ id: string }, ReturnType<typeof resumoDaExclusao>> = {
  ...daConta,
  entrada: z.strictObject({ id: z.uuid() }),
  async carregar(contexto, { id }) {
    const sessoes: SessaoDoPlano[][] = [];
    for (const { plano } of await planosDoCurso(contexto, id))
      sessoes.push(await sessoesDeAgora(contexto, plano));
    return resumoDaExclusao(sessoes, momentoDe(contexto));
  },
  montar: (resumo) => resumo,
};

export const consultasDoPlano = {
  previaDoPlano,
  planos,
  planoDeEstudos,
  planoNaExclusaoDoCurso,
};

export const copiaDoPlano = {
  tipo: "plano_de_estudos",
  consulta: "planos",
  vista: "sync_study_plans",
} as const;

export const inventarioDoPlano = {
  tabela: "public.study_plans",
  colunas: {
    owner_id: "identificacao",
    id: "tecnico",
    version: "tecnico",
    state: "texto",
    deleted: "tecnico",
    created_at: "tecnico",
    changed_at: "tecnico",
    changed_channel: "tecnico",
  },
  guarda: "Seus planos de estudo: a prova, o tempo por dia e o que cada sessão cobre.",
  para: "Distribuir o estudo na agenda até a prova e replanejar quando você pedir.",
  prazo: "Enquanto a conta existir.",
  recebe: ["hospedagem", "banco"],
} as const;

export const dadosDoPlano = {
  leitura: {
    planos: {
      titulo: "Planos de estudo",
      arquivo: "planos-de-estudo",
      campos: { state: { rotulo: "Prova, tempo e sessões" }, deleted: { rotulo: "Excluído" } },
    },
  },
  exportar: async ({ banco, titular }: Contexto) =>
    (
      await sql`SELECT id, version, state, deleted FROM study_plans
        WHERE owner_id = ${titular} ORDER BY id`.execute(banco)
    ).rows,
  excluirDoTitular: async ({ banco, titular }: Contexto) => {
    await sql`DELETE FROM study_plans WHERE owner_id = ${titular}`.execute(banco);
  },
};
