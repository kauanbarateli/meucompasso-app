import { useSyncExternalStore } from "react";

type Filtro = { own_visible: boolean; hidden_connections: string[] };
let atual: { conta: string; filtro: Filtro; versaoConfirmada: number | null } | null = null;
const ouvintes = new Set<() => void>();

export function mascararFiltro(conta: string, filtro: Filtro | null) {
  if (filtro) atual = { conta, filtro, versaoConfirmada: null };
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

/** A regra da tela para o horário que uma escolha ainda não salva esconde. */
export function passaNaMascara(
  mascara: Filtro,
  item: {
    busy?: true | undefined;
    external?: { sources: { connection_id: string }[] } | undefined;
  },
) {
  if (item.busy) return false;
  if (item.external)
    return !item.external.sources.some((origem) =>
      mascara.hidden_connections.includes(origem.connection_id),
    );
  return mascara.own_visible;
}

export function filtrosIguais(a: Filtro, b: Filtro) {
  return (
    a.own_visible === b.own_visible &&
    a.hidden_connections.length === b.hidden_connections.length &&
    a.hidden_connections.every((id) => b.hidden_connections.includes(id))
  );
}

/** Só a resposta do pedido correspondente pode confirmar a máscara ainda em uso. */
export function confirmarEnvioDoFiltro(conta: string, filtro: Filtro, versao: number) {
  if (atual?.conta === conta && filtrosIguais(atual.filtro, filtro))
    atual.versaoConfirmada = versao;
}

/** Uma leitura antiga, inclusive igual ao novo filtro, não confirma uma escolha ainda pendente. */
export function reconhecerFiltroLido(conta: string, filtro: Filtro, versao: number) {
  if (atual?.conta !== conta || atual.versaoConfirmada === null) return;
  if (versao >= atual.versaoConfirmada && filtrosIguais(atual.filtro, filtro))
    mascararFiltro(conta, null);
}
