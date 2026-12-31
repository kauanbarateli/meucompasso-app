/**
 * O SQL da fila. A posse é a linha em `running` com prazo; a versão dela sobe a cada tomada e
 * a cada desfecho, e é o que impede o executor antigo de gravar por cima do novo.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { type RawBuilder, sql } from "kysely";
import type { Transacao } from "../modulo.ts";
import { LIMITES } from "./limites.ts";
import { type AlertaDeOperacao, IDADE_DA_FILA_MS } from "./regras-diagnostico.ts";

export interface Posse {
  titular: Id;
  id: Id;
  versao: number;
  modulo: string;
  tipo: string;
  entidade: Id;
  tentativas: number;
  criadoEm: Date;
  /** Até quando a posse vale, pelo relógio de quem a tomou. */
  venceEm: Date;
  /** Trabalho de uma conta em exclusão: roda na transação dela. */
  naExclusao: boolean;
}

export const somar = (momento: Instante, ms: number) => new Date(Date.parse(momento) + ms);

/**
 * Devolve à fila o que teve a posse vencida. Quem ainda está com a linha travada não é
 * tocado: a própria transação dele se recusa a concluir.
 */
export async function recuperarVencidas(
  banco: Transacao,
  agora: Instante,
  /** Módulos que deixam algo certo quando a fila desiste. */
  comDesistencia: readonly string[] = [],
) {
  const suspensa = sql`NOT public.conta_ativa_para_limpeza(jobs.owner_id)`;
  const esgotado = sql`attempts >= ${LIMITES.tentativas} AND NOT (${suspensa})`;
  // O processo caiu na última tentativa e o módulo tem o que acertar: aqui não se escreve no
  // papel do titular. A posse é renovada, e o executor grava a falha junto com a desistência.
  const aEncerrar = sql`(${esgotado}) AND kind = ANY (${[...comDesistencia]}::text[])`;
  const { rows } = await sql<Posse & { status: string }>`
    UPDATE jobs SET
      status = CASE WHEN ${aEncerrar} THEN 'running'
                    WHEN ${esgotado} THEN 'failed' ELSE 'pending' END,
      finished_at = CASE WHEN ${esgotado} AND NOT (${aEncerrar}) THEN ${agora}::timestamptz END,
      lease_until = CASE WHEN ${aEncerrar} THEN ${somar(agora, LIMITES.posseMs)}::timestamptz END,
      attempts = CASE WHEN ${suspensa} THEN greatest(attempts - 1, 0) ELSE attempts END,
      version = version + 1,
      error_type = 'PosseVencida',
      error_code = NULL
    WHERE ctid = ANY (ARRAY(
      SELECT ctid FROM jobs
      WHERE status = 'running' AND lease_until <= ${agora}
        AND public.conta_ativa_para_limpeza(owner_id) IS NOT NULL
      FOR UPDATE SKIP LOCKED
    ))
    RETURNING owner_id AS titular, id, version AS versao, kind AS modulo, status,
      entity_type AS tipo, entity_id AS entidade, attempts AS tentativas,
      created_at AS "criadoEm", lease_until AS "venceEm", false AS "naExclusao"
  `.execute(banco);
  return rows;
}

/**
 * Toma, de cada módulo, os vencidos mais antigos que cabem no limite dele. De cada conta
 * conectada, só o mais antigo, e nenhum enquanto outro dela estiver em curso. No módulo que
 * divide as vagas por pessoa, vem primeiro o mais antigo de cada uma, depois o segundo, até o
 * teto. Quem chama já segura a trava da fila: a conta do que está em curso vale até o fim.
 */
export function consultaDeTomada(
  modulos: readonly string[],
  agora: Instante,
  /** `módulo:tipo` do que ainda roda numa conta em exclusão. */
  revogacoes: readonly string[] = [],
  /** Os módulos que dividem as vagas por pessoa. */
  porPessoa: readonly string[] = [],
) {
  const inteiros = modulos.filter((id) => !porPessoa.includes(id));
  const divididos = modulos.filter((id) => porPessoa.includes(id));
  const vencido = (j: string) =>
    sql`${sql.ref(`${j}.status`)} = 'pending'
        AND coalesce(${sql.ref(`${j}.run_at`)}, ${sql.ref(`${j}.created_at`)}) <= ${agora}`;
  /** Conta suspensa só anda para revogar o que a exclusão dela precisa revogar. */
  const podeAndar = (j: string, ativa: RawBuilder<unknown>) => sql`CASE
            WHEN ${ativa} THEN true
            WHEN ${sql.ref(`${j}.kind`)} || ':' || ${sql.ref(`${j}.entity_type`)}
                = ANY(${[...revogacoes]}::text[])
              THEN public.em_revogacao(${sql.ref(`${j}.owner_id`)})
            ELSE false
          END`;
  const naVezDaConta = sql`(j.connection_id IS NULL OR (
            NOT EXISTS (
              SELECT 1 FROM jobs r
              WHERE r.connection_id = j.connection_id AND r.status = 'running'
            )
            AND NOT EXISTS (
              SELECT 1 FROM jobs o
              WHERE o.connection_id = j.connection_id AND ${vencido("o")}
                AND (coalesce(o.run_at, o.created_at), o.id)
                  < (coalesce(j.run_at, j.created_at), j.id)
            )
          ))`;
  // Para dividir é preciso olhar todos os vencidos do módulo, e não só os que cabem.
  const divisao = divididos.length
    ? sql`vencidos AS MATERIALIZED (
      SELECT j.ctid AS linha, j.owner_id, j.kind, j.entity_type, j.id,
        coalesce(j.run_at, j.created_at) AS quando
      FROM jobs j
      WHERE j.kind = ANY(${divididos}::text[]) AND ${vencido("j")} AND ${naVezDaConta}
    ), pessoas AS MATERIALIZED (
      -- A situação da conta se pergunta uma vez por pessoa, e não por trabalho.
      SELECT d.owner_id, public.conta_ativa_para_limpeza(d.owner_id) AS ativa
      FROM (SELECT DISTINCT owner_id FROM vencidos) d
    ), elegiveis AS (
      SELECT v.linha, v.owner_id, v.kind, v.id, v.quando
      FROM vencidos v JOIN pessoas p USING (owner_id)
      WHERE ${podeAndar("v", sql`p.ativa`)}
    ), em_curso AS (
      SELECT kind, owner_id, count(*) AS quantos FROM jobs
      WHERE status = 'running' AND kind = ANY(${divididos}::text[])
      GROUP BY kind, owner_id
    ), tetos AS (
      SELECT kind, CASE WHEN count(*) > 1 THEN ${LIMITES.porPessoa}::int
                        ELSE ${LIMITES.porPessoaSozinha}::int END AS teto
      FROM (SELECT kind, owner_id FROM elegiveis UNION SELECT kind, owner_id FROM em_curso) u
      GROUP BY kind
    ), numerados AS (
      SELECT e.linha, e.kind, e.quando, e.id, coalesce(c.quantos, 0)
        + row_number() OVER (PARTITION BY e.kind, e.owner_id ORDER BY e.quando, e.id) AS vez
      FROM elegiveis e LEFT JOIN em_curso c USING (kind, owner_id)
    ), na_fila AS (
      SELECT n.linha, n.kind,
        row_number() OVER (PARTITION BY n.kind ORDER BY n.vez, n.quando, n.id) AS posicao
      FROM numerados n JOIN tetos t USING (kind)
      WHERE n.vez <= t.teto
    ),`
    : sql``;
  const dosDivididos = divididos.length
    ? sql`UNION ALL
      SELECT d.linha FROM (
        SELECT j.ctid AS linha FROM jobs j
        WHERE j.status = 'pending' AND j.ctid = ANY (ARRAY(
          SELECT f.linha FROM na_fila f
          WHERE f.posicao <= ${LIMITES.porModulo}
            - coalesce((SELECT sum(c.quantos) FROM em_curso c WHERE c.kind = f.kind), 0)
        ))
        FOR UPDATE SKIP LOCKED
      ) d`
    : sql``;
  return sql<{
    titular: Id;
    id: Id;
    versao: number;
    modulo: string;
    tipo: string;
    entidade: Id;
    tentativas: number;
    criadoEm: Date;
    venceEm: Date;
    naExclusao: boolean;
  }>`
    WITH ${divisao} escolhidos AS MATERIALIZED (
      SELECT c.linha
      FROM unnest(${inteiros}::text[]) AS m (kind)
      CROSS JOIN LATERAL (
        SELECT j.ctid AS linha FROM jobs j
        WHERE j.kind = m.kind AND ${vencido("j")}
          AND ${podeAndar("j", sql`public.conta_ativa_para_limpeza(j.owner_id)`)}
          AND ${naVezDaConta}
        ORDER BY coalesce(j.run_at, j.created_at), j.id
        LIMIT greatest(${LIMITES.porModulo} - (
          SELECT count(*) FROM jobs r WHERE r.kind = m.kind AND r.status = 'running'
        ), 0)
        FOR UPDATE SKIP LOCKED
      ) c
      ${dosDivididos}
    )
    UPDATE jobs SET
      status = 'running',
      attempts = jobs.attempts + 1,
      version = jobs.version + 1,
      lease_until = ${somar(agora, LIMITES.posseMs)}
    -- Pelo endereço das linhas já travadas: a junção leria a fila inteira.
    WHERE jobs.ctid = ANY (ARRAY(SELECT linha FROM escolhidos))
    RETURNING jobs.owner_id AS titular, jobs.id, jobs.version AS versao, jobs.kind AS modulo,
      jobs.entity_type AS tipo, jobs.entity_id AS entidade, jobs.attempts AS tentativas,
      jobs.created_at AS "criadoEm", jobs.lease_until AS "venceEm",
      public.em_revogacao(jobs.owner_id) AS "naExclusao"
  `;
}

/**
 * Um tomador por vez, até confirmar: sem isso, dois contariam os mesmos em curso e passariam
 * juntos do limite.
 */
export async function tomar(
  banco: Transacao,
  modulos: readonly string[],
  agora: Instante,
  {
    verificarCorreio = false,
    verificarExclusoes = false,
    revogacoes = [] as readonly string[],
    porPessoa = [] as readonly string[],
    comDesistencia = [] as readonly string[],
    conferirFila = undefined as
      | ((banco: Transacao, agora: Instante) => Promise<AlertaDeOperacao | null>)
      | undefined,
  } = {},
) {
  const corte = somar(agora, -IDADE_DA_FILA_MS);
  const {
    rows: [estado],
  } = await sql<{
    correio: boolean;
    exclusoes: boolean;
    atrasada: boolean;
    alerta_ativo: boolean;
    alertas: AlertaDeOperacao[];
    bloqueada: boolean;
  }>`
    SELECT pg_advisory_xact_lock(hashtext('jobs')),
      CASE WHEN ${verificarCorreio} THEN public.correio_pendente(${agora}::timestamptz)
           ELSE false END AS correio,
      CASE WHEN ${verificarExclusoes} THEN public.ha_exclusao_a_fazer(${agora}::timestamptz)
           ELSE false END AS exclusoes,
      CASE WHEN ${Boolean(conferirFila)} THEN EXISTS (
        SELECT 1 FROM jobs WHERE
          status = 'pending' AND coalesce(run_at, created_at) <= ${corte}
          OR status = 'running' AND lease_until <= ${corte}
      ) ELSE false END AS atrasada,
      CASE WHEN ${Boolean(conferirFila)} THEN coalesce((
        SELECT active FROM operation_diagnostics.episodes WHERE code = 'fila_atrasada'
      ), false) ELSE false END AS alerta_ativo,
      recovery.observe_copy(${agora}::timestamptz) AS alertas,
      recovery.write_blocked() AS bloqueada
  `.execute(banco);
  let alertaFila: AlertaDeOperacao | null = null;
  if (conferirFila && (estado?.atrasada || estado?.alerta_ativo)) {
    await sql`SAVEPOINT diagnostico_da_fila`.execute(banco);
    try {
      alertaFila = await conferirFila(banco, agora);
    } catch {
      await sql`ROLLBACK TO SAVEPOINT diagnostico_da_fila`.execute(banco);
    }
    await sql`RELEASE SAVEPOINT diagnostico_da_fila`.execute(banco);
  }
  if (estado?.bloqueada !== false)
    return {
      recuperadas: [],
      aEncerrar: [] as Posse[],
      posses: [],
      correio: false,
      exclusoes: false,
      alertas: estado?.alertas ?? [],
      alertaFila,
    };
  const recuperadas = await recuperarVencidas(banco, agora, comDesistencia);
  const consulta = consultaDeTomada(modulos, agora, revogacoes, porPessoa);
  const { rows } = await consulta.execute(banco);
  return {
    recuperadas,
    aEncerrar: recuperadas.filter((linha) => linha.status === "running") as Posse[],
    posses: rows as Posse[],
    correio: estado?.correio ?? false,
    exclusoes: estado?.exclusoes ?? false,
    alertas: estado?.alertas ?? [],
    alertaFila,
  };
}

/** Passado o tempo, o banco encerra a conexão, e nada da transação fica. */
export async function limitarDuracao(banco: Transacao) {
  await sql`SELECT set_config('transaction_timeout', ${`${LIMITES.gravarMs}ms`}, true)`.execute(
    banco,
  );
}

/** A linha, se ainda for desta execução. */
const daPosse = (posse: Pick<Posse, "titular" | "id" | "versao">) =>
  sql`owner_id = ${posse.titular} AND id = ${posse.id} AND version = ${posse.versao}
      AND status = 'running'`;

/** Trava a linha até o fim da transação. Falso: a posse venceu ou passou a outro. */
export async function travar(
  banco: Transacao,
  posse: Pick<Posse, "titular" | "id" | "versao">,
  agora: Instante,
) {
  const { rows } = await sql`
    SELECT 1 FROM jobs WHERE ${daPosse(posse)} AND lease_until > ${agora} FOR UPDATE
  `.execute(banco);
  return rows.length === 1;
}

export async function concluir(
  banco: Transacao,
  posse: Posse,
  desfecho: { status: "done" | "canceled"; agora: Instante; duracaoMs: number },
) {
  const { numAffectedRows } = await sql`
    UPDATE jobs SET status = ${desfecho.status}, finished_at = ${desfecho.agora},
      lease_until = NULL, version = version + 1, duration_ms = ${desfecho.duracaoMs},
      error_type = NULL, error_code = NULL
    WHERE ${daPosse(posse)} AND lease_until > ${desfecho.agora}
  `.execute(banco);
  return numAffectedRows === 1n;
}

export async function falhar(
  banco: Transacao,
  posse: Posse,
  falha: {
    agora: Instante;
    /** Espera pedida pelo provedor. */
    esperaMs: number;
    tipo: string;
    codigo: string | null;
    duracaoMs: number;
  },
) {
  const definitiva = posse.tentativas >= LIMITES.tentativas;
  const espera = Math.max(LIMITES.esperasMs[posse.tentativas - 1] ?? 0, falha.esperaMs);
  const { numAffectedRows } = await sql`
    UPDATE jobs SET status = ${definitiva ? "failed" : "pending"},
      run_at = ${definitiva ? sql`run_at` : sql`${somar(falha.agora, espera)}`},
      finished_at = ${definitiva ? falha.agora : null},
      lease_until = NULL, version = version + 1,
      error_type = ${falha.tipo}, error_code = ${falha.codigo},
      duration_ms = ${falha.duracaoMs}
    WHERE ${daPosse(posse)} AND lease_until > ${falha.agora}
  `.execute(banco);
  return numAffectedRows === 1n ? (definitiva ? "falha_definitiva" : "repetir") : "posse_perdida";
}

/**
 * O alvo está desligado: o trabalho volta a esperar, sem gastar tentativa. Sem espera, fica com o
 * horário que tinha.
 */
export async function devolver(
  banco: Transacao,
  posse: Posse,
  agora: Instante,
  esperaMs: number | null,
  pausaDaCopia = false,
) {
  const { numAffectedRows } = await sql`
    UPDATE jobs SET status = 'pending', attempts = attempts - 1,
      run_at = ${esperaMs === null ? sql`run_at` : sql`${somar(agora, esperaMs)}`},
      lease_until = NULL, version = version + 1,
      error_type = ${pausaDaCopia ? "PausaDaCopia" : "Desligado"},
      error_code = ${pausaDaCopia ? "indisponivel" : "modulo_desligado"}
    WHERE ${daPosse(posse)} AND status = 'running'
      AND (${pausaDaCopia} OR lease_until > ${agora})
  `.execute(banco);
  return numAffectedRows === 1n;
}

/** O módulo está desativado pela pessoa: o trabalho termina sem efeito de fora (ADR 0095). */
export async function cancelarDesativado(banco: Transacao, posse: Posse, agora: Instante) {
  const { numAffectedRows } = await sql`
    UPDATE jobs SET status = 'canceled', finished_at = ${agora}, lease_until = NULL,
      version = version + 1, error_type = 'Desativado', error_code = 'modulo_desativado'
    WHERE ${daPosse(posse)} AND lease_until > ${agora}
  `.execute(banco);
  return numAffectedRows === 1n;
}
