/** Cada passo tem nome, diz quanto durou e, na falha, o nome vai no erro. */
export type Dizer = (linha: string) => void;

const segundos = (desde: number) => `${((Date.now() - desde) / 1000).toFixed(1)} s`;

export async function passo<T>(
  dizer: Dizer,
  nome: string,
  trabalho: () => T | Promise<T>,
): Promise<T> {
  const inicio = Date.now();
  dizer(`▶ ${nome}`);
  try {
    const resultado = await trabalho();
    dizer(`✔ ${nome} (${segundos(inicio)})`);
    return resultado;
  } catch (erro) {
    const motivo = erro instanceof Error ? erro.message : String(erro);
    dizer(`✖ ${nome} (${segundos(inicio)})`);
    throw new Error(`Falhou no passo ${nome}: ${motivo}`, { cause: erro });
  }
}
