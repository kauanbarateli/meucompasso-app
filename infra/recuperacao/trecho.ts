/**
 * O trecho da trilha: o estado atual das linhas que mudaram desde a cópia anterior. Quem
 * recolhe e quem aplica ficam juntos, porque o formato é o contrato entre os dois.
 *
 * Aplicar é apagar todas as chaves citadas e inserir as linhas que existiam. Assim não há
 * ordem que esbarre em chave única, e aplicar de novo dá o mesmo resultado.
 */
import type pg from "pg";
import { ACESSOS_DESCARTADOS_NA_RESTAURACAO, identificador } from "./catalogo.ts";
import { diagnosticarBanco, FalhaDaRecuperacao } from "./diagnostico.ts";

interface Trecho {
  tables: {
    schema: string;
    table: string;
    key_columns: string[];
    /** Objetos JSON do Postgres preservados como texto, inclusive números acima de 2⁵³. */
    keys: string;
    /** As linhas que ainda existem, no formato de texto do Postgres, que não perde tipo. */
    rows: string[];
  }[];
  sequences: { name: string; value: string }[];
}

const nome = (schema: string, table: string) => `${identificador(schema)}.${identificador(table)}`;

async function consultar(
  conexao: pg.Client,
  sql: string,
  parametros: unknown[],
  passo: string,
  tabela?: string,
) {
  try {
    return await conexao.query(sql, parametros);
  } catch (erro) {
    throw diagnosticarBanco(erro, passo, tabela);
  }
}

const compararChaves = (colunas: string[], alias = "k") =>
  colunas
    .map((coluna) => {
      const chave = identificador(coluna);
      return `t.${chave} = ${alias}.${chave}`;
    })
    .join(" AND ");

async function linhasDasChaves(
  conexao: pg.Client,
  schema: string,
  table: string,
  colunas: string[],
  chaves: string,
) {
  const tabela = nome(schema, table);
  const { rows } = await consultar(
    conexao,
    `SELECT t::text AS linha
       FROM jsonb_populate_recordset(NULL::${tabela}, $1::jsonb) AS k
       JOIN ${tabela} AS t ON ${compararChaves(colunas)}`,
    [chaves],
    "ler linhas do trecho",
    `${schema}.${table}`,
  );
  return rows.map((r): string => r.linha);
}

/** Compara as chaves do candidato com as linhas do ponto anterior, na oficina. */
async function conferirRemocoes(destino: pg.Client, tabelas: Trecho["tables"]) {
  for (const { schema, table, key_columns, keys, rows } of tabelas) {
    const tabela = nome(schema, table);
    const rotulo = `${schema}.${table}`;
    const { rows: baixas } = await consultar(
      destino,
      `SELECT count(*) AS linhas
         FROM jsonb_populate_recordset(NULL::${tabela}, $1::jsonb) AS k
         JOIN ${tabela} AS t ON ${compararChaves(key_columns)}
        WHERE NOT EXISTS (
          SELECT 1 FROM unnest($2::text[]) AS v(linha)
           CROSS JOIN LATERAL (SELECT (v.linha::${tabela}).*) AS confirmada
           WHERE ${compararChaves(key_columns, "confirmada")}
        )`,
      [keys, rows],
      "contar remoções do trecho",
      rotulo,
    );
    const removidas = BigInt(baixas[0].linhas);
    if (removidas === 0n) continue;
    const { rows: totais } = await consultar(
      destino,
      `SELECT count(*) AS linhas FROM ${tabela}`,
      [],
      "contar linhas do ponto anterior",
      rotulo,
    );
    if (2n * removidas > BigInt(totais[0].linhas)) {
      throw new FalhaDaRecuperacao("conferir remoções do trecho", "MAIORIA_REMOVIDA", rotulo);
    }
  }
}

/** Dentro da transação da cópia: tudo sai do mesmo retrato. */
export async function recolher(conexao: pg.Client) {
  const { rows: mudancas } = await conexao.query(`
    SELECT schema_name, table_name, key_columns, seqs, keys::text AS keys,
           jsonb_array_length(keys) AS quantidade_de_chaves
      FROM (
        SELECT c.schema_name, c.table_name, t.key_columns, array_agg(c.seq) AS seqs,
               jsonb_agg(DISTINCT c.key) AS keys
          FROM recovery.changes c JOIN recovery.tables t USING (schema_name, table_name)
         WHERE NOT (c.schema_name = 'identity' AND c.table_name IN ('daily_network_key', 'password_attempt', 'password_denial', 'registration_daily_slot'))
         GROUP BY 1, 2, 3
      ) AS anotadas
     ORDER BY 1, 2`);
  const trecho: Trecho = { tables: [], sequences: [] };
  const comAusencias: Trecho["tables"] = [];
  const lidas: string[] = [];
  for (const {
    schema_name,
    table_name,
    key_columns,
    seqs,
    keys,
    quantidade_de_chaves,
  } of mudancas) {
    const tabela = {
      schema: schema_name,
      table: table_name,
      key_columns,
      keys,
      rows: await linhasDasChaves(conexao, schema_name, table_name, key_columns, keys),
    };
    trecho.tables.push(tabela);
    if (
      tabela.rows.length < quantidade_de_chaves &&
      !ACESSOS_DESCARTADOS_NA_RESTAURACAO.includes(`${schema_name}.${table_name}`)
    ) {
      comAusencias.push(tabela);
    }
    for (const seq of seqs) lidas.push(seq);
  }
  const { rows: sequencias } = await conexao.query(`
    SELECT format('%I.%I', schemaname, sequencename) AS name, last_value::text AS value
      FROM pg_sequences
     WHERE schemaname <> 'recovery' AND last_value IS NOT NULL ORDER BY 1`);
  trecho.sequences = sequencias;
  const conteudo = Buffer.from(JSON.stringify(trecho));
  return {
    conteudo,
    lidas,
    conferirRemocoes: (destino: pg.Client) => conferirRemocoes(destino, comAusencias),
    async conferir(destino: pg.Client) {
      for (const { schema, table, key_columns, keys, rows } of trecho.tables) {
        const montadas = await linhasDasChaves(destino, schema, table, key_columns, keys);
        montadas.sort();
        rows.sort();
        if (montadas.length !== rows.length || montadas.some((linha, i) => linha !== rows[i])) {
          throw new FalhaDaRecuperacao("conferir trecho", "LINHAS_DIVERGENTES");
        }
      }
      for (const { name, value } of trecho.sequences) {
        const { rows } = await destino.query("SELECT pg_sequence_last_value($1)::text AS value", [
          name,
        ]);
        if (rows[0].value !== value) {
          throw new FalhaDaRecuperacao("conferir trecho", "SEQUENCIA_DIVERGENTE");
        }
      }
    },
  };
}

/**
 * Como superusuário e com `session_replication_role = replica`: os gatilhos e as referências
 * já valeram na origem, e disparar de novo mudaria o que se está repondo.
 */
export async function aplicar(conexao: pg.Client, conteudo: Buffer) {
  let trecho: Trecho;
  try {
    trecho = JSON.parse(conteudo.toString("utf8")) as Trecho;
  } catch {
    throw new FalhaDaRecuperacao("ler trecho", "TRECHO_ILEGIVEL");
  }
  const { tables, sequences } = trecho;
  await conexao.query("BEGIN");
  await conexao.query("SET LOCAL log_min_messages = panic");
  await conexao.query("SET LOCAL session_replication_role = replica");
  for (const { schema, table, keys, key_columns } of tables) {
    const tabela = nome(schema, table);
    const juncao = compararChaves(key_columns);
    await consultar(
      conexao,
      `DELETE FROM ${tabela} AS t
        USING jsonb_populate_recordset(NULL::${tabela}, $1::jsonb) AS k WHERE ${juncao}`,
      [keys],
      "remover chaves do trecho",
      `${schema}.${table}`,
    );
  }
  for (const { schema, table, rows } of tables) {
    if (rows.length === 0) continue;
    const tabela = nome(schema, table);
    const rotulo = `${schema}.${table}`;
    const gravaveis = await consultar(
      conexao,
      `SELECT attname FROM pg_attribute
        WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped
          AND attgenerated = '' ORDER BY attnum`,
      [tabela],
      "conferir colunas do trecho",
      rotulo,
    );
    const colunas = gravaveis.rows.map(({ attname }) => identificador(attname));
    if (colunas.length === 0) {
      for (const _ of rows) {
        await consultar(
          conexao,
          `INSERT INTO ${tabela} DEFAULT VALUES`,
          [],
          "inserir trecho",
          rotulo,
        );
      }
      continue;
    }
    const valores = colunas.map((coluna) => `(v.linha::${tabela}).${coluna}`).join(", ");
    await consultar(
      conexao,
      `INSERT INTO ${tabela} (${colunas.join(", ")}) OVERRIDING SYSTEM VALUE
       SELECT ${valores} FROM unnest($1::text[]) AS v(linha)`,
      [rows],
      "inserir trecho",
      rotulo,
    );
  }
  for (const { name, value } of sequences) {
    await conexao.query("SELECT setval($1, $2)", [name, value]);
  }
  await conexao.query("COMMIT");
}
