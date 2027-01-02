/** A chave das conexões das provas: 32 bytes legíveis, visivelmente falsos, uma por ambiente. */
export const chaveDasConexoes = (ambiente: string): string =>
  Buffer.from(`chave-falsa-${ambiente}`.padEnd(32, "-").slice(0, 32)).toString("base64");
