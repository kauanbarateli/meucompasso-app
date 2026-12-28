/**
 * Porta do banco. O pedido de uma pessoa só existe dentro de `comoPessoa`: a transação
 * assume o papel dela e diz quem é o titular, e os dois somem quando a transação termina.
 * `comoExecutor` é a exceção da fila, com um papel que não alcança dado de ninguém.
 */
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import type { Id } from "@app/base/identificadores";
import { Kysely, PostgresDialect, sql } from "kysely";
import pg, { type PoolConfig } from "pg";
import { Recusa } from "./lib/recusa.ts";
import type { Transacao } from "./modulo.ts";

export interface Banco {
  comoPessoa<T>(
    titular: Id,
    trabalho: (banco: Transacao) => Promise<T>,
    /** `escreveNaConta`: quem vai gravar na linha da conta toma a trava forte na abertura. */
    opcoes?: {
      retrato?: boolean;
      escreveNaConta?: boolean;
      exclusaoDaConta?: boolean;
      prazoFila?: boolean;
      prazoExportacao?: boolean;
    },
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
type RetornoDeConexao = (...argumentos: unknown[]) => unknown;
const prazoDaCopia = new AsyncLocalStorage<{ fim: number; agora: () => number }>();
export class CopiaPausada extends Recusa {
  constructor() {
    super("indisponivel", mensagemDaPausa);
  }
}

const mensagemDaPausa =
  "As gravações estão temporariamente pausadas. Tente novamente em instantes.";

function conferirPrazo() {
  const prazo = prazoDaCopia.getStore();
  if (prazo && prazo.agora() >= prazo.fim) throw new Recusa("indisponivel", mensagemDaPausa);
}

/** O trabalho posterior é independente do prazo do pedido que o agendou. */
export function foraDoPrazoDaCopia<T>(executar: () => T): T {
  return prazoDaCopia.exit(executar);
}

/** Confere uma vez antes da primeira escrita, com prazo monotônico para todo o pedido. */
export async function comPrazoDaCopia<T>(
  banco: Banco,
  executar: () => Promise<T>,
  agora: () => number = () => performance.now(),
): Promise<T> {
  const fim = agora() + 30_000;
  const { rows } = await banco.conexoes.query<{ bloqueada: boolean }>(
    "SELECT recovery.write_blocked() AS bloqueada",
  );
  if (rows[0]?.bloqueada !== false || agora() >= fim)
    throw new Recusa("indisponivel", mensagemDaPausa);
  return prazoDaCopia.run({ fim, agora }, executar);
}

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

/** O que o `pg` diz, sem código, quando o prazo para conseguir uma conexão acaba. */
const PRAZO_DE_CONEXAO = new Set([
  "timeout exceeded when trying to connect",
  "Connection terminated due to connection timeout",
]);

/** Sai como o "conexões demais" do banco, que o diagnóstico e a repetição já conhecem. */
function comCodigoDeSemVaga<T>(erro: T): T {
  if (erro instanceof Error && PRAZO_DE_CONEXAO.has(erro.message))
    Object.assign(erro, { code: "53300" });
  return erro;
}

export function criarBanco(configuracao: PoolConfig): Banco {
  const conexoes = new pg.Pool({ ...configuracao, verify: conferirPapel });
  const donos = new WeakMap<pg.PoolClient, Anotacao>();
  // O pg-pool entrega quem esperava no contexto de quem liberou a conexão. Preserve o
  // contexto original também quando a biblioteca usa a variante de callback.
  const conectar = conexoes.connect;
  conexoes.connect = ((...argumentos: unknown[]) => {
    if (typeof argumentos[0] === "function") {
      const retorno = AsyncResource.bind(argumentos[0] as RetornoDeConexao);
      argumentos[0] = ((erro, ...resto) =>
        retorno(comCodigoDeSemVaga(erro), ...resto)) as RetornoDeConexao;
      return Reflect.apply(conectar, conexoes, argumentos);
    }
    return (Reflect.apply(conectar, conexoes, argumentos) as Promise<unknown>).catch((erro) => {
      throw comCodigoDeSemVaga(erro);
    });
  }) as typeof conexoes.connect;
  // Conexão que cai, parada ou em uso, não pode derrubar o processo. Quem estava usando
  // recebe o erro pela própria consulta.
  conexoes.on("error", () => {});
  conexoes.on("connect", (conexao) => {
    conexao.query = ((...argumentos: unknown[]) => {
      // A biblioteca também usa conexões diretamente. Depois do prazo só pode desfazer.
      const comando = argumentos[0];
      const texto =
        typeof comando === "string"
          ? comando
          : typeof comando === "object" && comando !== null && "text" in comando
            ? comando.text
            : undefined;
      if (
        typeof texto !== "string" ||
        !/^\s*(?:ROLLBACK\b|RESET\s+transaction_timeout\b)/i.test(texto)
      ) {
        try {
          conferirPrazo();
        } catch (erro) {
          const retorno = argumentos.at(-1);
          if (typeof retorno === "function") {
            queueMicrotask(() => retorno(erro));
            return;
          }
          return Promise.reject(erro);
        }
      }
      return Reflect.apply(pg.Client.prototype.query, conexao, argumentos);
    }) as typeof conexao.query;
    conexao.on("error", (erro: Error & { code?: string }) => {
      const anotacao = donos.get(conexao);
      if (anotacao) anotacao.corte ??= erro.code;
    });
  });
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

  async function transacaoDaPessoa<T>(
    titular: Id,
    trabalho: (banco: Transacao) => Promise<T>,
    {
      retrato = false,
      leitura = false,
      escreveNaConta = false,
      exclusaoDaConta = false,
      prazoFila = false,
      prazoExportacao = false,
    }: {
      retrato?: boolean;
      leitura?: boolean;
      escreveNaConta?: boolean;
      exclusaoDaConta?: boolean;
      prazoFila?: boolean;
      prazoExportacao?: boolean;
    } = {},
  ) {
    if (!leitura && !retrato && !exclusaoDaConta) conferirPrazo();
    const autorizada = prazoDaCopia.getStore() !== undefined;
    const anotacao: Anotacao = {};
    const executar = async (conexao: typeof banco) => {
      const transacao = conexao.transaction();
      // O isolamento e a proteção contra escrita entram antes de adquirir o retrato.
      const comIsolamento = retrato
        ? transacao.setIsolationLevel("repeatable read").setAccessMode("read only")
        : leitura
          ? transacao.setAccessMode("read only")
          : transacao;
      return comIsolamento.execute(async (transacao) => {
        const soLe = leitura || retrato;
        // Escritas seguram a conta até o commit: a suspensão não pode passar por elas. Quem grava
        // na própria linha não pode subir a trava depois (duas subidas se esperam), e a trava
        // dela é outra, numa ida à parte.
        const travaNaPropriaLinha = escreveNaConta && !soLe;
        // As funções fazem a mesma consulta pela linha do titular, com e sem `FOR SHARE`.
        const suspensao = travaNaPropriaLinha
          ? sql`false`
          : soLe
            ? sql`NOT public.conta_ativa_para_renovacao(${titular}::uuid)`
            : sql`NOT public.conta_ativa_para_limpeza(${titular}::uuid)`;
        // Papel, ajustes e suspensão vão na mesma ida. A ordem de avaliação é a do executor, e
        // o limite da trava já vale quando a conta é travada; a recusa não depende da ordem. O
        // prazo herdado já corre:
        // o zero o desarma, e o valor seguinte arma o escolhido, sem alterar a sessão
        // compartilhada. A permissão de `write_blocked` é conferida antes da troca de papel:
        // o login do serviço a tem por conta própria.
        const configuracao = await sql<{ bloqueada: boolean; suspensa: boolean }>`
            SELECT set_config('role', 'app_person', true),
                   set_config('app.owner_id', ${titular}, true),
                   set_config('lock_timeout', '5s', true),
                   set_config('statement_timeout', '10s', true),
                   set_config('transaction_timeout', '0', true),
                   set_config('transaction_timeout', ${retrato ? "10min" : prazoFila ? "3s" : prazoExportacao ? "30s" : "20s"}, true),
                   CASE WHEN ${retrato || leitura || exclusaoDaConta || autorizada} THEN false
                        ELSE recovery.write_blocked() END AS bloqueada,
                   ${suspensao} AS suspensa
          `.execute(transacao);
        if (configuracao.rows[0]?.bloqueada !== false) {
          throw new CopiaPausada();
        }
        // Só o `false` do banco deixa passar.
        let suspensa = configuracao.rows[0]?.suspensa !== false;
        if (travaNaPropriaLinha) {
          const { rows } = await sql<{ suspensa: boolean }>`
            SELECT deletion_requested_at IS NOT NULL AS suspensa
            FROM accounts WHERE owner_id = ${titular} FOR NO KEY UPDATE
          `.execute(transacao);
          suspensa = rows[0]?.suspensa ?? false;
        }
        if (suspensa) throw new Recusa("conta_suspensa");
        try {
          return await trabalho(transacao);
        } catch (erro) {
          // Cortada durante um comando, o código vem nele, e o `rollback` que falha depois
          // o esconderia.
          const { code, severity } = erro as { code?: string; severity?: string };
          if (severity === "FATAL") anotacao.corte ??= code;
          throw erro;
        }
      });
    };
    try {
      return await emCurso.run(anotacao, () => executar(banco));
    } catch (erro) {
      throw anotacao.corte ? new TransacaoCortada(anotacao.corte) : erro;
    }
  }

  const comoPessoa: Banco["comoPessoa"] = (titular, trabalho, opcoes) =>
    transacaoDaPessoa(titular, trabalho, opcoes);

  return {
    conexoes,
    comoPessoa,
    lerComoPessoa: (titular, trabalho) => transacaoDaPessoa(titular, trabalho, { leitura: true }),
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

/** As datas do pedido, para a tela da conta suspensa. Nulo quando não há pedido. */
export async function exclusaoPendente(
  banco: Banco,
  titular: Id,
): Promise<{ prazo: Date; fuso: string } | null> {
  const conexao = await banco.conexoes.connect();
  try {
    await conexao.query("BEGIN READ ONLY");
    await conexao.query("SET LOCAL ROLE app_person");
    await conexao.query("SELECT set_config('app.owner_id', $1, true)", [titular]);
    const { rows } = await conexao.query<{ prazo: Date | null; fuso: string }>(
      "SELECT deletion_due_at AS prazo, timezone AS fuso FROM accounts WHERE owner_id = $1",
      [titular],
    );
    await conexao.query("COMMIT");
    const [linha] = rows;
    return linha?.prazo ? { prazo: linha.prazo, fuso: linha.fuso } : null;
  } catch (erro) {
    await conexao.query("ROLLBACK");
    throw erro;
  } finally {
    conexao.release();
  }
}

/** Única exceção à guarda: desistir, na própria conta e antes do vencimento. */
export async function desistirDaExclusao(
  banco: Banco,
  titular: Id,
  sessao: string,
  agora: string,
): Promise<boolean> {
  const conexao = await banco.conexoes.connect();
  try {
    await conexao.query("BEGIN");
    await conexao.query("SET LOCAL ROLE app_person");
    await conexao.query("SELECT set_config('app.owner_id', $1, true)", [titular]);
    const { rows } = await conexao.query<{ desistiu: boolean }>(
      "SELECT desistir_exclusao_atual($1::uuid, $2::timestamptz) AS desistiu",
      [sessao, agora],
    );
    await conexao.query("COMMIT");
    return rows[0]?.desistiu === true;
  } catch (erro) {
    await conexao.query("ROLLBACK");
    throw erro;
  } finally {
    conexao.release();
  }
}

/**
 * A transação de uma conta em exclusão: a guarda da suspensão não vale, e só entra conta com a
 * exclusão aberta. `app_eraser` apaga, e só o que é do titular; `app_person` serve ao que um
 * módulo faz antes de os dados saírem (ADR 0070).
 *
 * A linha de `accounts` é a primeira trava, sempre: nada novo aponta para a conta enquanto a
 * transação não acaba. Quem só lê não trava.
 */
export function transacaoDaExclusao<T>(
  banco: Pick<Banco, "comoExecutor">,
  titular: Id,
  papel: "app_person" | "app_eraser",
  trabalho: (banco: Transacao) => Promise<T>,
  { travar = true, abrir }: { travar?: boolean; abrir?: (banco: Transacao) => Promise<void> } = {},
): Promise<T> {
  return banco.comoExecutor(async (transacao) => {
    await sql`
      SELECT set_config('role', 'app_eraser', true), set_config('app.owner_id', ${titular}, true)
    `.execute(transacao);
    if (travar) {
      await sql`SELECT 1 FROM accounts WHERE owner_id = ${titular} FOR UPDATE`.execute(transacao);
    }
    await abrir?.(transacao);
    const { rows } = await sql`
      SELECT 1 FROM account_erasures WHERE owner_id = ${titular}
    `.execute(transacao);
    if (!rows.length) throw new SemExclusaoAberta();
    if (papel === "app_person") await sql`SET LOCAL ROLE app_person`.execute(transacao);
    return trabalho(transacao);
  });
}

/** A conta não está em exclusão, ou já saiu. */
export class SemExclusaoAberta extends Error {
  constructor() {
    super("A conta não está em exclusão.");
    this.name = "SemExclusaoAberta";
  }
}
