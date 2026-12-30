import { comCookieDeAparencia } from "../../../../servidor/aparencia.ts";
import { api } from "../../../../servidor/montagem.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

export async function POST(pedido: Request) {
  const copia = pedido.clone();
  const resposta = await api().tratar(pedido);
  if (!resposta.ok) return resposta;
  const corpo = await copia.json().catch(() => null);
  if (corpo?.command !== "mudarAparencia") return resposta;
  const recibo = await resposta
    .clone()
    .json()
    .catch(() => null);
  if (recibo?.receipt?.result !== "applied") return resposta;
  try {
    const endereco = new URL("/api/v1/consultas/minhaConta", pedido.url);
    const leitura = await api().tratar(new Request(endereco, { headers: pedido.headers }));
    if (!leitura.ok) return resposta;
    const dados = await leitura.json().catch(() => null);
    return comCookieDeAparencia(resposta, dados?.data?.aparencia, pedido);
  } catch {
    // O comando já tem recibo: a leitura posterior não pode desfazer sua confirmação.
    return resposta;
  }
}
