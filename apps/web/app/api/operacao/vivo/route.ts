/** A sonda externa confere somente a página, sem acordar o banco. */
export function GET() {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export const HEAD = GET;
