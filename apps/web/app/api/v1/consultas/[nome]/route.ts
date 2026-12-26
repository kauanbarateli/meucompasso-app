import { api, MODULOS } from "../../../../../servidor/montagem.ts";
import { recursoNaoEncontrado } from "../../../../../servidor/nao-encontrado.ts";

async function tratar(pedido: Request) {
  const nome = new URL(pedido.url).pathname.split("/").at(-1) ?? "";
  if (!MODULOS.some((modulo) => Object.hasOwn(modulo.consultas, nome)))
    return recursoNaoEncontrado();
  return api().tratar(pedido);
}

export {
  tratar as GET,
  tratar as POST,
  tratar as PUT,
  tratar as PATCH,
  tratar as DELETE,
  tratar as HEAD,
  tratar as OPTIONS,
};
