/** Como a tela diz o título e a data de uma nota. */
export const tituloNaLista = (titulo: string, primeiraLinha: string) =>
  titulo.trim() || primeiraLinha || "Nota sem título";

/** "Hoje, 10:48", "Ontem, 16:20" ou "14 de mar., 19:10", no fuso da conta. */
export function quando(instante: string, agora: string, fuso: string | undefined) {
  const opcoes: Intl.DateTimeFormatOptions = fuso ? { timeZone: fuso } : {};
  const dia = new Intl.DateTimeFormat("en-CA", opcoes);
  const hora = new Intl.DateTimeFormat("pt-BR", { ...opcoes, hour: "2-digit", minute: "2-digit" });
  const quandoFoi = new Date(instante);
  const hoje = new Date(agora);
  const escrito = dia.format(quandoFoi);
  if (escrito === dia.format(hoje)) return `Hoje, ${hora.format(quandoFoi)}`;
  if (escrito === dia.format(new Date(hoje.getTime() - 86_400_000))) {
    return `Ontem, ${hora.format(quandoFoi)}`;
  }
  const data = new Intl.DateTimeFormat("pt-BR", { ...opcoes, day: "numeric", month: "short" });
  return `${data.format(quandoFoi)}, ${hora.format(quandoFoi)}`;
}
