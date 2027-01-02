/** A posição da obra a que uma nota se refere. Tudo opcional. */
export interface Referencia {
  chapter: number | null;
  page: number | null;
  season: number | null;
  episode: number | null;
}

export interface MedidasDaObra {
  kind: "book" | "series" | "film";
  page_count: number | null;
  season_episodes: readonly (number | null)[] | null;
}

/** O motivo, em palavras, de a posição não caber na obra; nulo quando cabe. */
export function recusaDaReferencia(obra: MedidasDaObra, referencia: Referencia): string | null {
  const { chapter, page, season, episode } = referencia;
  if (episode !== null && season === null) return "Informe a temporada do episódio.";
  if (obra.kind !== "book" && (chapter !== null || page !== null)) {
    return "Capítulo e página são de livro.";
  }
  if (obra.kind !== "series" && (season !== null || episode !== null)) {
    return "Temporada e episódio são de série.";
  }
  if (page !== null && obra.page_count !== null && page > obra.page_count) {
    return `O livro tem ${obra.page_count} páginas.`;
  }
  if (season === null) return null;
  const temporadas = obra.season_episodes ?? [];
  if (season > temporadas.length) return "Essa temporada ainda não foi cadastrada.";
  const total = temporadas[season - 1] ?? null;
  return episode !== null && total !== null && episode > total
    ? `A ${season}ª temporada tem ${total} episódios.`
    : null;
}

/** "Capítulo 4 · Página 84"; nulo quando a pessoa não informou posição. */
export function referenciaEscrita({ chapter, page, season, episode }: Referencia): string | null {
  const partes = [
    chapter !== null && `Capítulo ${chapter}`,
    page !== null && `Página ${page}`,
    season !== null && `Temporada ${season}`,
    episode !== null && `Episódio ${episode}`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : null;
}
