/** Fica fechado até existir uma credencial própria de operação. */
export const GET = (_pedido: Request) =>
  new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
