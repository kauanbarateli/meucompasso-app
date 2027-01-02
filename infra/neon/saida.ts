/**
 * Nada de senha, endereço, computador da branch ou id do projeto em tela e arquivo. Quem
 * escreve passa antes por aqui.
 */

export function criarFiltro(iniciais: readonly string[]) {
  const segredos = new Set(iniciais.filter(Boolean));
  const limpar = (texto: string) =>
    [...segredos]
      .reduce((resto, segredo) => resto.replaceAll(segredo, "[oculto]"), texto)
      .replace(/postgres(ql)?:\/\/[^\s"']+/gi, "[endereço]")
      .replace(/npg_[A-Za-z0-9]+/g, "[oculto]")
      .replace(/[\w.-]*\.neon\.tech/gi, "[computador]");
  return {
    limpar,
    esconder(segredo: string) {
      if (segredo) segredos.add(segredo);
    },
  };
}

export type Filtro = ReturnType<typeof criarFiltro>;

/** Toda escrita do processo na tela, inclusive a dos pacotes, passa pelo filtro. */
export function filtrarTela({ limpar }: Filtro) {
  for (const saida of [process.stdout, process.stderr]) {
    const escrever = saida.write.bind(saida) as (...args: unknown[]) => boolean;
    saida.write = ((parte: string | Uint8Array, ...resto: unknown[]) => {
      const texto = typeof parte === "string" ? parte : Buffer.from(parte).toString("utf8");
      return escrever(limpar(texto), ...resto);
    }) as typeof saida.write;
  }
}
