/** Contas e conexões no app: o que não pede a chave funciona aqui; conectar é no navegador. */
import { fuso } from "@app/base/tempo";
import { ConteudoClickUp } from "@app/clickup/interface";
import { acessoDoMac, canalDoApp } from "@app/cliente/mac";
import { ContasEConexoes } from "@app/conexoes/interface";
import { useMinhaConta } from "@app/conta/interface";
import { SeAtiva } from "@app/painel/interface";
import { type ComponentProps, useCallback } from "react";

/** O endereço é fixo no app: a página pede a tela, e não diz para onde o navegador vai. */
const abrirNoNavegador = () => acessoDoMac(canalDoApp()).abrirConexoes();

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
  return (
    <ContasEConexoes
      abrirNoNavegador={abrirNoNavegador}
      conteudoDoServico={{ clickup: detalheClickUp }}
      fuso={conta?.fuso ?? fuso("UTC")}
    />
  );
}
