/** A sessão é da conta; o plano e a Agenda mantêm a sessão planejada, sem cópia como tarefa. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import type { Canal, ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { estadoDoCurso } from "../contrato.ts";
import { linhasVivas, sessoesPlanejadas } from "./plano-no-servidor.ts";
import {
  criacaoPermitida,
  cursoComAulaConcluida,
  ehASessaoPlanejada,
  estadoPersistido,
  lerSessao,
  materiaEAulaExistem,
  SESSAO_INDISPONIVEL,
  TRANSICOES,
  type Transicao,
  tarefaDaSessao,
  transicaoPermitida,
} from "./montagem.ts";
import { type EstadoDaSessao, sessaoEmTexto } from "./sessao-contrato.ts";
import { sessoesDaConta } from "./sessao-leitura.ts";

type Linha = {
  id: string;
  version: number;
  state: string;
  changed_at: Date;
  changed_channel: Canal;
};
async function linha(contexto: Contexto, id: Id) {
  return (
    await sql<Linha>`SELECT id, version, state, changed_at, changed_channel FROM study_sessions WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(
      contexto.banco,
    )
  ).rows[0];
}

const sessao: Entidade = {
  tipo: "sessao_de_estudo",
  async ler(contexto, id) {
    const lida = await linha(contexto, id);
    return lida
      ? {
          versao: lida.version,
          campos: { state: lida.state },
          alteradoEm: instante(new Date(lida.changed_at).toISOString()),
          canal: lida.changed_channel,
        }
      : null;
  },
  async inserir(contexto, id, { campos, agora, versao, canal }) {
    await sql`INSERT INTO study_sessions (owner_id, id, version, state, created_at, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${versao}, ${estadoPersistido(campos.state as string, null, agora)}, ${agora}, ${agora}, ${canal})`.execute(
      contexto.banco,
    );
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    const anterior = await linha(contexto, id);
    if (!anterior) throw new Error("Sessão ausente.");
    await sql`UPDATE study_sessions SET version = ${versao}, state = ${estadoPersistido(campos.state as string, anterior.state, agora)}, changed_at = ${agora}, changed_channel = ${canal}
      WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
  },
  async remover() {
    throw new Error("O registro usa desfazer reversível.");
  },
};
const acesso = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  entidade: sessao,
  campos: sessaoEmTexto,
  sigilosos: ["state"],
} as const;

async function cursoEPlanoExistem(contexto: Contexto, estado: EstadoDaSessao) {
  const [curso] = (
    await sql<{
      state: string;
    }>`SELECT state FROM study_courses WHERE owner_id = ${contexto.titular} AND id = ${estado.course_id} AND NOT deleted`.execute(
      contexto.banco,
    )
  ).rows;
  if (!curso) return false;
  if (!materiaEAulaExistem(estadoDoCurso.parse(JSON.parse(curso.state)), estado)) return false;
  if (!estado.planned_id) return true;
  return (await sessoesPlanejadas(contexto)).some((planejada) =>
    ehASessaoPlanejada(planejada, estado),
  );
}
/** A aula muda pelo mesmo comando e na mesma transação da sessão. */
async function concluirAula(contexto: Contexto, estado: EstadoDaSessao) {
  if (!estado.complete_lesson || !estado.lesson_id) return null;
  const [linha] = (
    await sql<{
      state: string;
      version: number;
    }>`SELECT state, version FROM study_courses WHERE owner_id = ${contexto.titular} AND id = ${estado.course_id} AND NOT deleted`.execute(
      contexto.banco,
    )
  ).rows;
  if (!linha) throw new Error("Curso ausente.");
  const proximo = cursoComAulaConcluida(linha.state, estado);
  if (proximo === null) return null;
  return {
    comando: "editarCurso",
    entityId: estado.course_id as Id,
    observedVersion: linha.version,
    changes: { state: { seen: linha.state, next: proximo } },
  };
}
function criar(status: "andando" | "concluida"): ComandoComImpedimento {
  return {
    ...acesso,
    operacao: "criar",
    podeSerJunto: true,
    acaoUtil: true,
    async juntoNaCriacao(contexto, _id, campos) {
      return concluirAula(contexto, lerSessao(campos.state as string));
    },
    async impedimento(contexto, _id, campos) {
      const estado = lerSessao(campos.state as string);
      if (!criacaoPermitida(estado, status)) return SESSAO_INDISPONIVEL;
      return (await cursoEPlanoExistem(contexto, estado)) ? null : SESSAO_INDISPONIVEL;
    },
  };
}
function mudar(transicao: Transicao): ComandoComImpedimento {
  return {
    ...acesso,
    operacao: "editar",
    semJuncao: true,
    acaoUtil: true,
    async junto(contexto, _id, campos) {
      return transicao.destino === "concluida"
        ? concluirAula(contexto, lerSessao(campos.state as string))
        : null;
    },
    async impedimento(contexto, id, campos) {
      const anterior = await linha(contexto, id);
      if (!anterior) return SESSAO_INDISPONIVEL;
      const antes = lerSessao(anterior.state);
      const depois = lerSessao(campos.state as string);
      return transicaoPermitida(antes, depois, transicao) ? null : SESSAO_INDISPONIVEL;
    },
  };
}
export const comandosDasSessoes = {
  iniciarSessaoEstudo: criar("andando"),
  registrarSessaoEstudo: criar("concluida"),
  pausarSessaoEstudo: mudar(TRANSICOES.pausarSessaoEstudo),
  retomarSessaoEstudo: mudar(TRANSICOES.retomarSessaoEstudo),
  encerrarSessaoEstudo: mudar(TRANSICOES.encerrarSessaoEstudo),
  corrigirSessaoEstudo: mudar(TRANSICOES.corrigirSessaoEstudo),
  desfazerSessaoEstudo: mudar(TRANSICOES.desfazerSessaoEstudo),
};
export const consultasDasSessoes = {
  sessoesDeEstudo: {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.ler",
    entrada: z.strictObject({}),
    carregar: sessoesDaConta,
    montar: (items: Linha[]) => ({
      items: items.map(({ id, version, state }) => ({ id, version, state })),
    }),
  },
} as const;
export const copiaDasSessoes = {
  tipo: "sessao_de_estudo",
  consulta: "sessoesDeEstudo",
  vista: "sync_study_sessions",
} as const;
export const inventarioDasSessoes = {
  tabela: "public.study_sessions",
  colunas: {
    owner_id: "identificacao",
    id: "tecnico",
    version: "tecnico",
    state: "texto",
    created_at: "tecnico",
    changed_at: "tecnico",
    changed_channel: "tecnico",
  },
  guarda: "Suas sessões de estudo, tempos e observações.",
  para: "Somar o estudo e permitir corrigir ou desfazer o registro.",
  prazo: "Enquanto a conta existir.",
  recebe: ["hospedagem", "banco"],
} as const;
export const dadosDasSessoes = {
  leitura: {
    sessoes: {
      titulo: "Sessões de estudo",
      arquivo: "sessoes-de-estudo",
      campos: { state: { rotulo: "Sessão, tempo e observação" } },
    },
  },
  async exportar(contexto: Contexto) {
    return (await sessoesDaConta(contexto)).map(({ id, version, state }) => ({
      id,
      version,
      state,
    }));
  },
  async excluirDoTitular(contexto: Contexto) {
    await sql`DELETE FROM study_sessions WHERE owner_id = ${contexto.titular}`.execute(
      contexto.banco,
    );
  },
};

/**
 * Com plano são várias leituras numa transação que não é só de Estudos. O ponto de volta desfaz a
 * falha delas sem levar o resto, e o prazo curto vale só aqui: voltar ao ponto repõe o anterior.
 */
async function isoladaNaTransacao<T>(banco: Contexto["banco"], ler: () => Promise<T>) {
  // Sem valores, o `pg` manda os dois comandos numa ida só.
  await sql`SAVEPOINT leitura_de_estudos; SET LOCAL statement_timeout = '2s'`.execute(banco);
  try {
    return await ler();
  } catch (erro) {
    // Sai sem a cara de erro do banco: a transação segue, e quem chama só deixa Estudos de fora.
    throw new Error("Estudos não respondeu.", { cause: erro });
  } finally {
    await sql`ROLLBACK TO SAVEPOINT leitura_de_estudos; RELEASE SAVEPOINT leitura_de_estudos`.execute(
      banco,
    );
  }
}

/** A fonte é uma projeção da Agenda e dos registros; ela não cria tarefa própria. */
export async function sessoesParaTarefas(contexto: Contexto) {
  const vivos = await linhasVivas(contexto);
  // Roda a cada abertura do Painel: sem plano, custa uma leitura só.
  if (!vivos.length) return [];
  return isoladaNaTransacao(contexto.banco, () => projetarSessoes(contexto, vivos));
}

async function projetarSessoes(contexto: Contexto, vivos: Awaited<ReturnType<typeof linhasVivas>>) {
  const hoje = diaCivilDe(contexto.agora, contexto.fuso);
  const planejadas = (await sessoesPlanejadas(contexto, vivos)).filter(({ data }) => data <= hoje);
  // Sem sessão planejada até hoje, os registros nem se leem.
  if (!planejadas.length) return [];
  const registros = (await sessoesDaConta(contexto)).map((linha) => ({
    ...linha,
    estado: lerSessao(linha.state),
  }));
  return planejadas.flatMap(
    (planejada) => tarefaDaSessao(planejada, registros, hoje, contexto.fuso) ?? [],
  );
}

/** A captura mostra apenas um título fixo dos registros que ainda pertencem ao titular. */
export async function titulosDasSessoes(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlyMap<Id, string>> {
  if (!ids.length) return new Map();
  const linhas = await sessoesDaConta(contexto);
  const pedidos = new Set<string>(ids);
  return new Map(
    linhas
      .filter((linha) => pedidos.has(linha.id) && lerSessao(linha.state).status !== "desfeita")
      .map((linha): [Id, string] => [linha.id as Id, "Sessão de estudo"]),
  );
}

/** A integração de hábitos lê só registros concluídos do titular, sem recriar sessões. */
export async function sessoesConcluidas(contexto: Contexto) {
  return (await sessoesDaConta(contexto)).flatMap(({ id, version, state }) => {
    const estado = lerSessao(state);
    return estado.status === "concluida" ? [{ id: id as Id, version, estado }] : [];
  });
}
