/** A sonda externa só verifica se o processo HTTP responde. */
export const GET = () =>
  new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
export const HEAD = GET;
