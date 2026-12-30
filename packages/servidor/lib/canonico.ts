/** JSON com as chaves em ordem: o mesmo conteúdo dá sempre o mesmo texto. */
export function canonico(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`;
  if (valor !== null && typeof valor === "object") {
    const pares = Object.entries(valor)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([chave, item]) => `${JSON.stringify(chave)}:${canonico(item)}`);
    return `{${pares.join(",")}}`;
  }
  return JSON.stringify(valor ?? null);
}

export const iguais = (a: unknown, b: unknown) => canonico(a) === canonico(b);
