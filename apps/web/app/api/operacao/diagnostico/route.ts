import { montagem } from "../../../../servidor/montagem.ts";

const fechado = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });

export const POST = (pedido: Request) => {
  if (process.env.DIAGNOSTICO_ATIVO !== "1") return fechado();
  return montagem().receberDiagnostico?.(pedido) ?? fechado();
};
