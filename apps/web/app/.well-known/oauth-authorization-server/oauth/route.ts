/** O mesmo documento de /oauth, no endereço que a RFC 8414 manda procurar. */
import { GET as autorizacao } from "../../../oauth/[...caminho]/route.ts";

export const GET = (pedido: Request) =>
  autorizacao(new Request(new URL("/oauth/.well-known/oauth-authorization-server", pedido.url)));
