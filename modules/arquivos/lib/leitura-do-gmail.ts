/** Nomes vindos de fora não podem mudar a direção do texto ao redor. */
export function limparDirecaoDoGmail(texto: string) {
  return texto.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f]/g, "");
}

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
    documento: corpo,
    links: [...links],
  };
}
