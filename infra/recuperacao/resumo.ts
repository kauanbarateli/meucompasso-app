/**
 * O retrato comparável de um banco: quantas linhas cada tabela tem e um resumo do conteúdo.
 * Serve para dizer se o restaurado é o esperado, sem copiar dado de pessoa para o relatório.
 */
import type pg from "pg";
import { identificador, TABELAS_DO_CATALOGO } from "./catalogo.ts";
import {
  diagnosticarBanco,
  diagnosticarLeituraDaOrigem,
  FalhaDaRecuperacao,
} from "./diagnostico.ts";
import { exigirLeituraDaOrigem, type Servidor } from "./servidor.ts";

export type Resumo = Record<string, { linhas: number; conteudo: string }>;

export async function resumoNaConexao(conexao: pg.Client): Promise<Resumo> {
  let tabela: string | undefined;
  try {
    const { rows: tabelas } = await conexao.query(`${TABELAS_DO_CATALOGO} ORDER BY 1, 2`);
    const resumo: Resumo = {};
    for (const { schema_name, table_name } of tabelas) {
      tabela = `${schema_name}.${table_name}`;
      const { rows } = await conexao.query(`
      SELECT count(*)::int AS linhas,
             md5(coalesce(string_agg(t::text, E'\\n' ORDER BY t::text COLLATE "C"), '')) AS conteudo
        FROM ${identificador(schema_name)}.${identificador(table_name)} AS t`);
      resumo[tabela] = rows[0];
    }
    return resumo;
  } catch (erro) {
    throw diagnosticarBanco(erro, "resumir banco", tabela);
  }
}

export async function resumoDoBanco(
  servidor: Servidor,
  local: "origem" | "destino" = "origem",
): Promise<Resumo> {
  const conexao = await (local === "destino" ? servidor.administrar() : servidor.conectar());
  try {
    if (local === "origem") await exigirLeituraDaOrigem(conexao);
    return await resumoNaConexao(conexao);
  } catch (erro) {
    throw local === "origem" ? diagnosticarLeituraDaOrigem(erro) : erro;
  } finally {
    await conexao.end();
  }
}

export async function conferirResumo(conexao: pg.Client, esperado: Resumo) {
  const montado = await resumoNaConexao(conexao);
  for (const tabela of new Set([...Object.keys(esperado), ...Object.keys(montado)])) {
    const antes = esperado[tabela];
    const depois = montado[tabela];
    if (!antes || !depois || antes.linhas !== depois.linhas || antes.conteudo !== depois.conteudo) {
      throw new FalhaDaRecuperacao("conferir completa", "RESUMO_DIVERGENTE", tabela);
    }
  }
}
