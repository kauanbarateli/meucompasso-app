/** O retrato de um esquema, para comparar antes e depois. Só estrutura e permissões. */
import type { Client } from "pg";

// `publicacao` é a anotação de quem publica, e não esquema do produto.
const FORA = "('pg_catalog', 'information_schema', 'pg_toast', 'publicacao')";

const CONSULTAS = [
  `SELECT format('coluna %s.%s.%s %s %s %s', n.nspname, c.relname, a.attname,
            format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid))
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped AND n.nspname NOT IN ${FORA}`,
  `SELECT format('regra %s %s %s', conrelid::regclass, conname, pg_get_constraintdef(oid))
     FROM pg_constraint WHERE connamespace::regnamespace::text NOT IN ${FORA}`,
  `SELECT format('indice %s', indexdef) FROM pg_indexes WHERE schemaname NOT IN ${FORA}`,
  `SELECT format('politica %s %s %s %s %s %s', tablename, policyname, roles, cmd, qual, with_check)
     FROM pg_policies`,
  `SELECT format('acesso %s %s %s', c.oid::regclass, c.relacl, c.relrowsecurity)
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ${FORA}`,
  `SELECT format('funcao %s', pg_get_functiondef(p.oid)) FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname NOT IN ${FORA}`,
  `SELECT format('aplicada %s %s', name, checksum) FROM migrations.applied`,
];

export async function retratoDoEsquema(conexao: Client): Promise<string[]> {
  const linhas: string[] = [];
  for (const consulta of CONSULTAS) {
    const { rows } = await conexao.query({ text: consulta, rowMode: "array" });
    linhas.push(...rows.map(([linha]) => String(linha)));
  }
  return linhas.sort();
}
