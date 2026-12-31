/** Aceita somente endereços de reunião HTTPS sem credenciais incorporadas. */
export function linkSeguroDoGoogle(valor: string | null): string | null {
  if (!valor) return null;
  try {
    const url = new URL(valor);
    return url.protocol === "https:" && url.hostname && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
