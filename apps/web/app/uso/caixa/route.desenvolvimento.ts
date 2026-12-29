import { paginaDaCaixa } from "../../../servidor/caixa-de-uso.ts";

export const dynamic = "force-dynamic";

export function GET(pedido: Request) {
  return paginaDaCaixa(pedido);
}
