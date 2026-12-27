/**
 * A única marcação permitida no conteúdo é o documento fixo abaixo. O HTML da origem vira
 * texto, nunca marcação. A moldura ainda recebe sandbox e política sem rede como defesa extra.
 */
const escapar = (texto: string) =>
  texto.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c] as string,
  );

export function prepararMensagemDoGmail(texto: string, html: string | null) {
  // Preferimos texto simples fornecido pela origem. Sem ele, o HTML aparece literalmente.
  const corpo = (texto || html || "").slice(0, 200_000);
  const links = new Set<string>();
  for (const encontro of corpo.matchAll(/https:\/\/[^\s<>"']+/gi)) {
    try {
      const destino = new URL(encontro[0]);
      if (
        destino.protocol === "https:" &&
        destino.hostname &&
        !destino.username &&
        !destino.password
      )
        links.add(destino.href);
    } catch {
      // Não oferecemos destino ambíguo.
    }
    if (links.size === 30) break;
  }
  return {
    documento: `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; form-action 'none'; base-uri 'none'"></head><body><pre>${escapar(corpo)}</pre></body></html>`,
    links: [...links],
  };
}
