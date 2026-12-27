export const buscar = (fetch: (url: string) => string) => fetch("/x");

export function rodar(process: () => void) {
  process();
}
