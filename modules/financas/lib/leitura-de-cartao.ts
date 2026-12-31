/** As duas leituras do cartão na tela (MC19-03). */
import { useCliente } from "@app/cliente/interface";
import { useCallback, useEffect, useState } from "react";
import {
  type CartoesLidos,
  type ExtratoLido,
  type FaturasLidas,
  respostaDasFaturas,
  respostaDosCartoes,
} from "../contrato.ts";

/** `sinal` novo pede a leitura de novo. Sem `id`, nada é pedido. */
function useLeitura<Lida>(
  nome: string,
  id: string | null | undefined,
  ler: (resposta: unknown) => Lida,
  sinal?: unknown,
) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{ de?: string; lido?: Lida; falhou?: boolean }>({});
  const [volta, setVolta] = useState(0);
  const chave = `${nome}:${id ?? ""}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: o sinal e a volta pedem de novo.
  useEffect(() => {
    if (id === undefined) return;
    let vale = true;
    porta
      .consultar(nome, id ? { id } : {})
      .then((resposta) => {
        if (vale) setEstado({ de: chave, lido: ler(resposta) });
      })
      .catch(() => {
        if (vale) setEstado({ de: chave, falhou: true });
      });
    return () => {
      vale = false;
    };
  }, [porta, chave, sinal, volta]);
  const reler = useCallback(() => setVolta((atual) => atual + 1), []);
  const vale = estado.de === chave;
  return { lido: vale ? estado.lido : undefined, falhou: vale && estado.falhou === true, reler };
}

/** Um extrato novo é a tela dizendo que algo mudou. */
export function useCartoes(extrato?: ExtratoLido) {
  const leitura = useLeitura<CartoesLidos>(
    "cartoes",
    null,
    (resposta) => respostaDosCartoes.parse(resposta),
    extrato,
  );
  // Ocultou agora: o que se leu à vista sai da tela, sem esperar a releitura.
  const velho = extrato?.oculto === true && leitura.lido?.oculto === false;
  return { ...leitura, lido: velho ? undefined : leitura.lido };
}

export const useFaturas = (id: string | undefined) =>
  useLeitura<FaturasLidas | null>("faturasDoCartao", id, (resposta) =>
    respostaDasFaturas.parse(resposta),
  );
