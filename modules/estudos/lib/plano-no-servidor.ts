/**
 * O plano no serviço: a prévia, o aceite, o replanejamento, a fixação e a remoção. As sessões são
 * compromissos da Agenda (ADR 0124); aqui fica o que cada uma cobre.
 */
import {
  criarSessoesDeEstudo,
  haSessaoGravada,
  horariosOcupados,
  retirarSessoesDeEstudo,
  type SessaoNaAgenda,
  sessoesNaAgenda,
} from "@app/agenda/servidor";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, instante, paredeDe, somarDias } from "@app/base/tempo";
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
  distribuir,
  type Mantida,
  minutosQueResolvem,
  type PedidoDePlano,
  type Sessao,
} from "./distribuicao.ts";
import {
  type AulaDoPlano,
  conteudoDoPlano,
  type Momento,
  planoNaTela,
  previaAindaVale,
  replanejar,
  type SessaoDoPlano,
  sessoesNaExclusaoDoCurso,
  sessoesOndeEstao,
  sessoesQueSaemComOPlano,
  tituloDaSessao,
  trocasDoReplanejamento,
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
  type SessaoGuardada,
} from "./plano-contrato.ts";
import { estadoDaSessao } from "./sessao-contrato.ts";
import { sessoesDaConta } from "./sessao-leitura.ts";

/** A prova mais distante que ganha plano: a agenda é lida dia a dia até ela. */
const DIAS_ATE_A_PROVA = 366;

type Linha = {
  id: string;
  version: number;
  state: string;
  deleted: boolean;
  changed_at: Date;
  changed_channel: Canal;
};
interface Materia {
  id: string;
  name: string;
  lessons: AulaDoPlano[];
}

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
): Promise<Materia | null> {
  const [curso] = (
    await sql<{ state: string }>`SELECT state FROM study_courses
      WHERE owner_id = ${titular} AND id = ${course_id} AND NOT deleted`.execute(banco)
  ).rows;
  if (!curso) return null;
  const { subjects } = JSON.parse(curso.state) as { subjects: Materia[] };
  return subjects.find((materia) => materia.id === subject_id) ?? null;
}

function momentoDaConta({ agora, fuso }: Contexto): Momento {
  const parede = paredeDe(agora, fuso);
  return {
    hoje: diaCivil(parede.slice(0, 10)),
    agora: Number(parede.slice(11, 13)) * 60 + Number(parede.slice(14, 16)),
  };
}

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
  const planejadas = [];
  for (const { id: planoId, state } of vivos ?? (await linhasVivas(contexto))) {
    const plano = ler(state);
    const materia = await materiaDoCurso(contexto, plano);
    if (!materia) continue;
    const nomes = nomesDasAulas(materia);
    const partes = new Map(plano.sessions.map((sessao) => [sessao.id, sessao]));
    for (const sessao of await sessoesDeAgora(contexto, plano))
      planejadas.push({
        id: sessao.id as Id,
        planoId: planoId as Id,
        cursoId: plano.course_id as Id,
        materiaId: plano.subject_id as Id,
        aulaId: sessao.aulaId as Id | null,
        tipo: sessao.tipo,
        data: sessao.data,
        inicio: sessao.inicio,
        minutos: sessao.minutos,
        fixada: sessao.fixada,
        titulo: tituloDaSessao(
          {
            ...sessao,
            parte: partes.get(sessao.id)?.part ?? 1,
            partes: partes.get(sessao.id)?.parts ?? 1,
          },
          materia.name,
          nomes,
        ),
      });
  }
  return planejadas.sort((a, b) => a.data.localeCompare(b.data) || a.inicio - b.inicio);
}

const longe = (prova: DiaCivil, { hoje }: Momento) => prova > somarDias(hoje, DIAS_ATE_A_PROVA);

/** O pedido à regra, com a agenda e o curso de agora. Nulo quando a matéria já não existe. */
async function reunir(
  contexto: Contexto,
  janela: Janela,
  plano: PlanoGuardado | null,
  planoId: string | null = null,
) {
  const materia = await materiaDoCurso(contexto, janela);
  if (!materia) return null;
  const momento = momentoDaConta(contexto);
  const existentes = plano ? await sessoesDeAgora(contexto, plano) : [];
  const registros = (await sessoesDaConta(contexto))
    .map(({ state }) => estadoDaSessao.parse(JSON.parse(state)))
    .filter(
      (registro) =>
        registro.status === "concluida" &&
        registro.course_id === janela.course_id &&
        registro.subject_id === janela.subject_id &&
        (registro.plan_id === planoId || registro.plan_id === null),
    );
  const estudado = new Map<string, number>();
  for (const registro of registros)
    if (registro.lesson_id)
      estudado.set(
        registro.lesson_id,
        (estudado.get(registro.lesson_id) ?? 0) + (registro.minutes ?? 0),
      );
  const concluidas = new Set(
    registros.flatMap((registro) => (registro.planned_id ? [registro.planned_id] : [])),
  );
  const minutosHoje = registros
    .filter((registro) => registro.day === momento.hoje)
    .reduce((total, registro) => total + (registro.minutes ?? 0), 0);
  const restamAulas = materia.lessons.some(
    (aula) => !aula.completed && (estudado.get(aula.id) ?? 0) < aula.minutes,
  );
  const { mantidas, retiradas, usadoHoje } = replanejar(
    existentes,
    momento,
    restamAulas,
    concluidas,
    minutosHoje,
  );
  const prova = diaCivil(janela.exam_on);
  const ocupados =
    prova > momento.hoje && !longe(prova, momento)
      ? await horariosOcupados(
          contexto,
          momento.hoje,
          prova,
          new Set(retiradas.map(({ id }) => id)),
        )
      : [];
  const pedido: PedidoDePlano = {
    aulas: conteudoDoPlano(materia.lessons, new Set(janela.removed), estudado),
    prova,
    hoje: momento.hoje,
    agora: momento.agora,
    minutosPorDia: janela.minutes_per_day,
    dias: janela.weekdays,
    faixa: { inicio: janela.from, fim: janela.to },
    ocupados,
    mantidas,
    usadoHoje,
  };
  return { materia, momento, pedido, existentes, retiradas };
}

const nomesDasAulas = ({ lessons }: Materia) => new Map(lessons.map(({ id, name }) => [id, name]));

const comoRegra = ({ date, start, minutes, kind, lesson_id }: Omit<SessaoGuardada, "fixed">) => ({
  data: diaCivil(date),
  inicio: start,
  minutos: minutes,
  tipo: kind,
  aulaId: lesson_id,
});

const quando = ({ data, inicio, minutos }: Mantida) => ({
  date: data,
  start: inicio,
  minutes: minutos,
});

/** O que a tela mostra antes de qualquer coisa entrar na agenda. */
async function previa(contexto: Contexto, entrada: z.infer<typeof pedidoDePrevia>) {
  const { plan_id, ...janela } = entrada;
  const plano = plan_id ? await planoVivo(contexto, plan_id) : null;
  if (plan_id && plano?.subject_id !== janela.subject_id) return null;
  const reunido = await reunir(contexto, janela, plano, plan_id);
  if (!reunido) return null;
  const { materia, momento, pedido, retiradas } = reunido;
  if (longe(pedido.prova, momento)) return { status: "prova_distante" as const };
  const resultado = distribuir(pedido);
  if (resultado.situacao === "prova_passada") return { status: "prova_passada" as const };
  const nomes = nomesDasAulas(materia);
  const titulo = (sessao: Sessao) => tituloDaSessao(sessao, materia.name, nomes);
  const dadas = new Map(plano?.sessions.map((sessao) => [sessao.id, comoRegra(sessao)]));
  const { trocas, acrescentadas } = trocasDoReplanejamento(retiradas, resultado.sessoes, dadas);
  return {
    status: "calculada" as const,
    sessions: resultado.sessoes.map((sessao) => ({
      ...quando(sessao),
      kind: sessao.tipo,
      lesson_id: sessao.aulaId,
      part: sessao.parte,
      parts: sessao.partes,
      title: titulo(sessao),
    })),
    missing: resultado.faltam,
    leftovers: resultado.sobras.map((sobra) => ({
      kind: sobra.tipo,
      lesson_id: sobra.aulaId,
      minutes: sobra.minutos,
      title: tituloDaSessao({ ...sobra, ...VAZIA }, materia.name, nomes),
    })),
    minutes_that_fit: resultado.faltam ? minutosQueResolvem(pedido) : null,
    // Só no replanejamento: o que muda de lugar, com o horário de antes e o novo.
    changes: plano
      ? trocas.map(({ antes, depois, movida }) => ({
          session_id: antes.id,
          title: titulo({ ...antes, parte: 1, partes: 1 }),
          before: quando(antes),
          after: depois && quando(depois),
          moved: movida,
        }))
      : [],
    added: plano ? acrescentadas.length : 0,
  };
}
/** Uma sobra não tem hora; o nome não depende dela. */
const VAZIA = { data: "1970-01-01" as DiaCivil, inicio: 0, parte: 1, partes: 1 };

const recusa = { code: "registro_indisponivel", message: "Esta matéria não está disponível." };
const invalida = { code: "invalido", message: "Confira o plano." };
const mudou = { code: "agenda_mudou", message: "A agenda mudou desde a prévia." };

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
    return invalida;
  const reunido = await reunir(contexto, janela, plano, planoId);
  if (!reunido) return recusa;
  const { materia, momento, pedido } = reunido;
  if (pedido.prova <= momento.hoje || longe(pedido.prova, momento)) return invalida;
  const aulas = nomesDasAulas(materia);
  if (sessions.some(({ kind, lesson_id }) => kind === "aula" && !aulas.has(lesson_id ?? "")))
    return mudou;
  return previaAindaVale(pedido, sessions.map(comoRegra)) ? null : mudou;
}

const paraAAgenda = (
  sessoes: readonly Omit<SessaoGuardada, "fixed">[],
  materia: Materia,
): SessaoNaAgenda[] =>
  sessoes.map((sessao) => ({
    id: sessao.id as Id,
    titulo: tituloDaSessao(
      { ...comoRegra(sessao), parte: sessao.part, partes: sessao.parts },
      materia.name,
      nomesDasAulas(materia),
    ),
    data: diaCivil(sessao.date),
    inicio: sessao.start,
    minutos: sessao.minutes,
  }));

const livres = (sessoes: readonly Omit<SessaoGuardada, "fixed">[]): SessaoGuardada[] =>
  sessoes.map((sessao) => ({ ...sessao, fixed: false }));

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
  const saem = new Set(reunido.retiradas.map(({ id }) => id));
  await retirarSessoesDeEstudo(contexto, [...saem] as Id[], canal);
  await criarSessoesDeEstudo(contexto, paraAAgenda(sessions, reunido.materia), canal);
  // Fica o que continua na agenda, com o horário que o plano deu, para se saber o que foi movido.
  const ficam = new Set(reunido.existentes.map(({ id }) => id).filter((id) => !saem.has(id)));
  return {
    ...janela,
    sessions: [...anterior.sessions.filter(({ id }) => ficam.has(id)), ...livres(sessions)],
  };
}

async function retirarOPlano(contexto: Contexto, plano: PlanoGuardado, canal: Canal) {
  const materia = await materiaDoCurso(contexto, plano);
  const concluidas = new Set(materia?.lessons.filter((aula) => aula.completed).map(({ id }) => id));
  const registradas = new Set(
    (await sessoesDaConta(contexto)).flatMap(({ state }) => {
      const sessao = estadoDaSessao.parse(JSON.parse(state));
      return sessao.status === "concluida" && sessao.planned_id ? [sessao.planned_id] : [];
    }),
  );
  const saem = sessoesQueSaemComOPlano(
    await sessoesDeAgora(contexto, plano),
    momentoDaConta(contexto),
    concluidas,
  ).filter((sessao) => !registradas.has(sessao.id));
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
  const momento = momentoDaConta(contexto);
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
    const state = JSON.stringify({ ...janela, sessions: livres(sessions) });
    await sql`INSERT INTO study_plans
      (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${versao}, ${state}, false, ${agora}, ${agora}, ${canal})`.execute(
      contexto.banco,
    );
    await criarSessoesDeEstudo(contexto, paraAAgenda(sessions, materia), canal);
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    const anterior = await planoVivo(contexto, id);
    if (!anterior) throw new Error("Plano ausente.");
    let state: PlanoGuardado = anterior;
    const deleted = campos.deleted === true;
    if (deleted) await retirarOPlano(contexto, anterior, canal);
    else if (typeof campos.state === "string")
      state = await regravar(contexto, anterior, campos.state, canal, id);
    else
      state = {
        ...anterior,
        sessions: anterior.sessions.map((sessao) =>
          sessao.id === campos.session_id ? { ...sessao, fixed: campos.fixed === true } : sessao,
        ),
      };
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
      return { code: "invalido", message: "Esta matéria já tem um plano." };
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
    if (!anterior) return recusa;
    const state = campos.state as string;
    if (propostaDoPlano.parse(JSON.parse(state)).subject_id !== anterior.subject_id)
      return invalida;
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
    return plano?.sessions.some((sessao) => sessao.id === campos.session_id) ? null : recusa;
  },
};
const excluirPlano: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: exclusaoDoPlano,
  semJuncao: true,
  async impedimento(contexto, id) {
    return (await planoVivo(contexto, id)) ? null : recusa;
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
const planoNaExclusaoDoCurso: Consulta<
  { id: string },
  { planos: number; saem: number; ficam: SessaoDoPlano[] }
> = {
  ...daConta,
  entrada: z.strictObject({ id: z.uuid() }),
  async carregar(contexto, { id }) {
    const momento = momentoDaConta(contexto);
    const doCurso = await planosDoCurso(contexto, id);
    const resposta = { planos: doCurso.length, saem: 0, ficam: [] as SessaoDoPlano[] };
    for (const { plano } of doCurso) {
      const { saem, ficam } = sessoesNaExclusaoDoCurso(
        await sessoesDeAgora(contexto, plano),
        momento,
      );
      resposta.saem += saem.length;
      resposta.ficam.push(...ficam);
    }
    return resposta;
  },
  montar: ({ planos, saem, ficam }) => ({
    plans: planos,
    leaving: saem,
    staying: ficam.map(quando),
  }),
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
