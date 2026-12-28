import { comCookieDeAparencia } from "../../../../../servidor/aparencia.ts";
import { api } from "../../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

async function tratar(pedido: Request) {
  const resposta = await api().tratar(pedido);
  const nome = new URL(pedido.url).pathname.split("/").at(-1);
  if (nome !== "minhaConta" || !resposta.ok) return resposta;
  const corpo = await resposta
    .clone()
    .json()
    .catch(() => null);
  return comCookieDeAparencia(resposta, corpo?.data?.aparencia, pedido);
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
