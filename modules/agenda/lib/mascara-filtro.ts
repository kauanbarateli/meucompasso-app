import { useSyncExternalStore } from "react";

type Filtro = { own_visible: boolean; hidden_connections: string[] };
let atual: { conta: string; filtro: Filtro } | null = null;
const ouvintes = new Set<() => void>();

export function mascararFiltro(conta: string, filtro: Filtro | null) {
  if (filtro) atual = { conta, filtro };
  else if (atual?.conta === conta) atual = null;
  for (const ouvir of ouvintes) ouvir();
}

export function useMascaraDoFiltro(conta: string) {
  return useSyncExternalStore(
    (ouvir) => {
      ouvintes.add(ouvir);
      return () => {
        ouvintes.delete(ouvir);
      };
    },
    () => (atual?.conta === conta ? atual.filtro : null),
    () => null,
  );
}

export function filtrosIguais(a: Filtro, b: Filtro) {
  return (
    a.own_visible === b.own_visible &&
    a.hidden_connections.length === b.hidden_connections.length &&
    a.hidden_connections.every((id) => b.hidden_connections.includes(id))
  );
}
