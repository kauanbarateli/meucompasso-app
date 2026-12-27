/**
 * Porta do banco. O pedido de uma pessoa só existe dentro de `comoPessoa`: a transação
 * assume o papel dela e diz quem é o titular, e os dois somem quando a transação termina.
 * `comoExecutor` é a exceção da fila, com um papel que não alcança dado de ninguém.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Id } from "@app/base/identificadores";
import { Kysely, PostgresDialect, sql } from "kysely";
import pg, { type PoolConfig } from "pg";
import type { Transacao } from "./modulo.ts";

export interface Banco {
  comoPessoa<T>(
    titular: Id,
    trabalho: (banco: Transacao) => Promise<T>,
    opcoes?: { retrato?: boolean },
  ): Promise<T>;
  /** O mesmo, em transação que não escreve nem trava linha. */
  lerComoPessoa<T>(titular: Id, trabalho: (banco: Transacao) => Promise<T>): Promise<T>;
  /** O papel que atravessa contas, e só enxerga a fila e as datas do que vence. */
  comoExecutor<T>(trabalho: (banco: Transacao) => Promise<T>): Promise<T>;
  /** Conexões do papel do serviço, para a porta de identidade. */
  conexoes: pg.Pool;
  fechar(): Promise<void>;
}

/** O serviço foi ligado com um papel que passaria por cima das políticas por linha. */
export class PapelRecusado extends Error {
  constructor() {
    super("O papel de conexão do serviço pode ignorar as políticas por linha.");
    this.name = "PapelRecusado";
  }
}

/** O banco encerrou a conexão no meio da transação. Leva o código dele, nunca o texto. */
export class TransacaoCortada extends Error {
  readonly code: string;

  constructor(code: string) {
    super("O banco encerrou a conexão.");
    this.name = "TransacaoCortada";
    this.code = code;
  }
}

interface Anotacao {
  corte?: string | undefined;
}

/**
 * Sem comando em curso, só a própria conexão fica sabendo por que foi cortada, e o comando
 * seguinte falha sem dizer. Cada transação anota aqui o que a atingiu.
 */
const emCurso = new AsyncLocalStorage<Anotacao>();

const PAPEL_PODEROSO = `
  SELECT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE (rolsuper OR rolbypassrls) AND pg_has_role(session_user, oid, 'MEMBER')
  ) AS poderoso
`;

/**
 * Roda em cada conexão nova, antes de ela ser entregue: a primeira consulta de qualquer um,
 * do pedido à identidade, já encontra o papel conferido.
 */
function conferirPapel(conexao: pg.PoolClient, pronto: (erro?: Error) => void) {
  conexao
    .query(PAPEL_PODEROSO)
    .then(
      ({ rows }) => pronto(rows[0]?.poderoso === false ? undefined : new PapelRecusado()),
      pronto,
    );
}

export function criarBanco(configuracao: PoolConfig): Banco {
  const conexoes = new pg.Pool({ ...configuracao, verify: conferirPapel });
  const donos = new WeakMap<pg.PoolClient, Anotacao>();
  // Conexão que cai, parada ou em uso, não pode derrubar o processo. Quem estava usando
  // recebe o erro pela própria consulta.
  conexoes.on("error", () => {});
  conexoes.on("connect", (conexao) =>
    conexao.on("error", (erro: Error & { code?: string }) => {
      const anotacao = donos.get(conexao);
      if (anotacao) anotacao.corte ??= erro.code;
    }),
  );
  const pool = {
    async connect() {
      const anotacao = emCurso.getStore();
      const conexao = await conexoes.connect();
      if (anotacao) donos.set(conexao, anotacao);
      else donos.delete(conexao);
      return conexao;
    },
    end: () => conexoes.end(),
    options: conexoes.options,
  };
  // biome-ignore lint/suspicious/noExplicitAny: o serviço não conhece as tabelas dos módulos.
  const banco = new Kysely<any>({ dialect: new PostgresDialect({ pool }) });

  const comoPessoa: Banco["comoPessoa"] = async (titular, trabalho, { retrato = false } = {}) => {
    const anotacao: Anotacao = {};
    const transacao = banco.transaction();
    // O isolamento e a proteção contra escrita entram antes de a sessão adquirir o retrato.
    const comIsolamento = retrato
      ? transacao.setIsolationLevel("repeatable read").setAccessMode("read only")
      : transacao;
    try {
      return await emCurso.run(anotacao, () =>
        comIsolamento.execute(async (transacao) => {
          await sql`SET LOCAL ROLE app_person`.execute(transacao);
          await sql`
            SELECT set_config('app.owner_id', ${titular}, true),
                   set_config('lock_timeout', '5s', true),
                   set_config('statement_timeout', '10s', true)
          `.execute(transacao);
          try {
            return await trabalho(transacao);
          } catch (erro) {
            // Cortada durante um comando, o código vem nele, e o `rollback` que falha depois
            // o esconderia.
            const { code, severity } = erro as { code?: string; severity?: string };
            if (severity === "FATAL") anotacao.corte ??= code;
            throw erro;
          }
        }),
      );
    } catch (erro) {
      throw anotacao.corte ? new TransacaoCortada(anotacao.corte) : erro;
    }
  };

  return {
    conexoes,
    comoPessoa,
    lerComoPessoa: (titular, trabalho) =>
      comoPessoa(titular, async (transacao) => {
        // Depois da primeira consulta, o Postgres não deixa voltar atrás.
        await sql`SET TRANSACTION READ ONLY`.execute(transacao);
        return trabalho(transacao);
      }),
    async comoExecutor(trabalho) {
      return banco.transaction().execute(async (transacao) => {
        // Papel e limites em um comando: sem limite, um tomador preso seguraria os outros.
        await sql`
          SELECT set_config('role', 'app_worker', true),
                 set_config('lock_timeout', '5s', true),
                 set_config('statement_timeout', '30s', true)
        `.execute(transacao);
        return trabalho(transacao);
      });
    },
    fechar: () => banco.destroy(),
  };
}
