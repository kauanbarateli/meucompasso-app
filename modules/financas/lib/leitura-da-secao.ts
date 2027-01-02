/** A leitura de uma seção de Finanças, refeita quando a tela diz que algo mudou. */
import { useCliente } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import type { ExtratoLido } from "../contrato.ts";

/**
 * Um extrato novo é a tela dizendo que algo mudou. Oculto, os números saem da memória na hora;
 * sem leitura nova, nenhum número antigo fica.
 */
export function useLeituraDaSecao<Lida>(
  nome: string,
  mes: string | null,
  ler: (resposta: unknown) => Lida,
  extrato: ExtratoLido | undefined,
) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{ lido?: Lida; falhou?: boolean }>({});
  const [volta, setVolta] = useState(0);
  const oculto = extrato?.oculto ?? true;
  // biome-ignore lint/correctness/useExhaustiveDependencies: o extrato e a volta pedem de novo.
  useEffect(() => {
    if (oculto) {
      setEstado({});
      return;
    }
    let vale = true;
    porta
      .consultar(nome, mes ? { mes } : {})
      .then((resposta) => {
        if (vale) setEstado({ lido: ler(resposta) });
      })
      .catch(() => {
        if (vale) setEstado({ falhou: true });
      });
    return () => {
      vale = false;
    };
  }, [porta, nome, mes, extrato, volta]);
  return {
    oculto,
    lido: oculto ? undefined : estado.lido,
    falhou: estado.falhou === true,
    tentar: () => {
      setEstado({});
      setVolta((atual) => atual + 1);
    },
  };
}
