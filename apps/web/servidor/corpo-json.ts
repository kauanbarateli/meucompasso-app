/** Folga sobre os maiores campos aceitos. */
const CORPO_MAXIMO = 8 * 1024;

export function temCorpoJson(pedido: Request) {
  return /^application\/json\b/i.test(pedido.headers.get("content-type") ?? "");
}

export async function lerCorpo(pedido: Request): Promise<unknown> {
  if (!temCorpoJson(pedido)) return null;
  const pedacos: Uint8Array[] = [];
  let tamanho = 0;
  for await (const pedaco of pedido.body ?? []) {
    tamanho += pedaco.byteLength;
    if (tamanho > CORPO_MAXIMO) return null;
    pedacos.push(pedaco);
  }
  try {
    return JSON.parse(Buffer.concat(pedacos).toString("utf8"));
  } catch {
    return null;
  }
}
