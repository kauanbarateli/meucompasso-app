/**
 * Um Postgres em contêiner desta máquina, no que a recuperação precisa dele: conexões e as
 * ferramentas `pg_dump` e `pg_restore` da mesma versão do servidor.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type pg from "pg";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { conectar } from "../banco/local.ts";
import { FalhaDaRecuperacao, FaltaPermissaoNaOrigem } from "./diagnostico.ts";

/** Dono das tabelas: lê todas as contas, que é o que uma cópia precisa. */
export const DONO = "app_migrator";

// Um erro de conversão pode incluir a linha na mensagem principal, mesmo em modo terse.
const OPCOES_DO_REGISTRO =
  "-c log_min_messages=panic -c log_min_error_statement=panic -c log_statement=none " +
  "-c log_parameter_max_length_on_error=0";

// Classifica o motivo do pg_dump sem anexar a saída, que pode conter dados da origem.
const PERMISSAO_NO_DUMP =
  /^pg_dump: (?:error: (?:query failed: |connection to server [^\n]+ failed: )?|detail: Error message from server: )(?:ERROR|FATAL):[ \t]+(?:permission denied\b|query would be affected by row-level security policy\b)/m;

export interface Servidor {
  /** A base de que se fala. */
  base: string;
  /** Outra base no mesmo servidor. */
  naBase(base: string): Servidor;
  /** Na base, como o dono. */
  conectar(): Promise<pg.Client>;
  /** Como o superusuário do contêiner, na base pedida: para criar base e montar pontos. */
  administrar(base?: string): Promise<pg.Client>;
  /** Na origem usa o papel de leitura e confirmação. Na oficina a base é administrativa. */
  pgDump(argumentos: string[], local?: "origem" | "oficina"): Buffer;
  pgRestore(conteudo: Buffer): void;
}

export function servidorEmConteiner(
  banco: BancoLocal,
  conteiner: string,
  contexto?: string,
  papelDaOrigem = DONO,
): Servidor {
  const ferramenta = (
    nome: string,
    argumentos: string[],
    dadosDaOficina: boolean,
    entrada?: Buffer,
  ) => {
    const saida = spawnSync(
      "docker",
      [
        ...(contexto ? ["--context", contexto] : []),
        "exec",
        "--interactive",
        "--env",
        `PGOPTIONS=${dadosDaOficina ? OPCOES_DO_REGISTRO : "-c row_security=off"}`,
        ...(dadosDaOficina ? [] : ["--env", "LC_ALL=C"]),
        conteiner,
        nome,
        "--username",
        dadosDaOficina ? banco.usuario : papelDaOrigem,
        ...argumentos,
      ],
      { input: entrada, maxBuffer: 1024 * 1024 * 1024 },
    );
    if (saida.status !== 0) {
      if (!dadosDaOficina && PERMISSAO_NO_DUMP.test(saida.stderr?.toString("utf8") ?? "")) {
        throw new FaltaPermissaoNaOrigem(nome);
      }
      throw new FalhaDaRecuperacao(nome, `PROCESSO_${saida.status ?? "INTERROMPIDO"}`);
    }
    return saida.stdout;
  };

  return {
    base: banco.banco,
    naBase: (base) =>
      servidorEmConteiner({ ...banco, banco: base }, conteiner, contexto, papelDaOrigem),
    conectar: () => conectar(banco, papelDaOrigem, banco.banco),
    administrar: (base = banco.banco) => conectar(banco, banco.usuario, base, OPCOES_DO_REGISTRO),
    pgDump: (argumentos, local = "origem") =>
      ferramenta("pg_dump", [...argumentos, banco.banco], local === "oficina"),
    pgRestore: (conteudo) =>
      void ferramenta("pg_restore", ["--exit-on-error", "--dbname", banco.banco], true, conteudo),
  };
}

/** Liga a anotação das chaves mudadas em todas as tabelas (`captura.sql`). Pode repetir. */
export async function instalarCaptura(servidor: Servidor) {
  const conexao = await servidor.conectar();
  try {
    await conexao.query(readFileSync(new URL("./captura.sql", import.meta.url), "utf8"));
  } finally {
    await conexao.end();
  }
}

/** Exige acesso a todas as contas e faz o Postgres recusar se o privilégio cair depois. */
export async function exigirLeituraDaOrigem(conexao: pg.Client) {
  const { rows } = await conexao.query<{ rolbypassrls: boolean }>(
    "SELECT rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = current_user",
  );
  if (!rows[0]?.rolbypassrls) throw new FaltaPermissaoNaOrigem();
  await conexao.query("SET row_security = off");
}
