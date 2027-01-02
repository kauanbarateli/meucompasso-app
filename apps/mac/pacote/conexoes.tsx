/**
 * Contas e conexões no app: o que não pede autorização na página do serviço funciona aqui,
 * inclusive colar a chave; o resto se autoriza no navegador.
 */
import { fuso } from "@app/base/tempo";
import {
  AjudaDaChaveDoClickUp,
  CONECTAR_E_TRAZER_DO_CLICKUP,
  ConteudoClickUp,
} from "@app/clickup/interface";
import { acessoDoMac, canalDoApp, conectarPorChaveNoMac } from "@app/cliente/mac";
import { ContasEConexoes } from "@app/conexoes/interface";
import { useMinhaConta } from "@app/conta/interface";
import { SeAtiva } from "@app/painel/interface";
import { type ComponentProps, useCallback, useEffect, useState } from "react";

/** O endereço é fixo no app: a página pede a tela, e não diz para onde o navegador vai. */
const abrirNoNavegador = () => acessoDoMac(canalDoApp()).abrirConexoes();

type PedidoDeChave = Parameters<
  NonNullable<ComponentProps<typeof ContasEConexoes>["conectarPorChave"]>
>[0];

/** A chave segue pela ponte, e o app a leva só ao serviço (ADR 0145). */
const conectarPorChave = ({ reconectar, trazer, ...pedido }: PedidoDeChave) =>
  conectarPorChaveNoMac(canalDoApp(), {
    ...pedido,
    ...(reconectar && { reconectar }),
    ...(trazer && { trazer }),
  });

export function ConexoesNoMac() {
  const { dados: conta } = useMinhaConta();
  const detalheClickUp = useCallback(
    (props: ComponentProps<typeof ConteudoClickUp>) => (
      <SeAtiva modulo="clickup">
        <ConteudoClickUp {...props} fuso={conta?.fuso ?? fuso("UTC")} />
      </SeAtiva>
    ),
    [conta?.fuso],
  );
  const [peloClickUp, comecarPeloClickUp] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    // A primeira configuração manda para cá quem vai conectar o ClickUp.
    if (url.searchParams.get("conectar") !== "clickup") return;
    comecarPeloClickUp(true);
    url.searchParams.delete("conectar");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return (
    <ContasEConexoes
      abrirNoNavegador={abrirNoNavegador}
      conectarPorChave={conectarPorChave}
      conectarTrazendo={{ clickup: CONECTAR_E_TRAZER_DO_CLICKUP }}
      ajudaDaChave={{ clickup: <AjudaDaChaveDoClickUp /> }}
      comecarPelaChave={peloClickUp}
      chaveJaEscolhida={peloClickUp}
      conteudoDoServico={{ clickup: detalheClickUp }}
      fuso={conta?.fuso ?? fuso("UTC")}
    />
  );
}
