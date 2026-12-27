import { criarBanco, type Banco } from "@app/servidor/banco";

let banco: Banco | undefined;

/** A resposta pública não revela detalhes da falha. */
export async function GET() {
  const cabecalhos = { "cache-control": "no-store" };
  const endereco = process.env.BANCO_SERVICO_URL;
  if (!endereco) return new Response(null, { status: 503, headers: cabecalhos });
  banco ??= criarBanco({
    connectionString: endereco,
    max: 1,
    connectionTimeoutMillis: 500,
    query_timeout: 1_000,
    statement_timeout: 1_000,
    idleTimeoutMillis: 1_000,
  });
  try {
    await banco.conexoes.query("SELECT 1");
    return new Response(null, { status: 204, headers: cabecalhos });
  } catch {
    return new Response(null, { status: 503, headers: cabecalhos });
  }
}

export const HEAD = GET;
