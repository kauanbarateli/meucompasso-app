"use client";

import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";

import { lerProduto } from "@app/base/produto";
import { useCliente, useDiaDeHoje } from "@app/cliente/interface";
import { RodapeDaConta, useMinhaConta } from "@app/conta/interface";
import { Estrutura, type SecaoDeAjustes, type TelaRegistrada } from "@app/painel/interface";
import { ProvedorDeTarefas } from "@app/tarefas/interface";
import { Component, type ReactNode } from "react";
import { Assinatura } from "./assinatura.tsx";
import { ACOES_DAS_TAREFAS, SECOES, TELAS } from "./painel.ts";

class FronteiraDoProvedor extends Component<
  { children: ReactNode; reserva: ReactNode },
  { falhou: boolean }
> {
  override state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override componentDidCatch() {
    relatarFalhaDeRenderizacao();
  }
  override render() {
    return this.state.falhou ? this.props.reserva : this.props.children;
  }
}

/** Liga as telas registradas às portas fornecidas pela casca. */
export function EstruturaDaCasca({
  telas = TELAS,
  secoes = SECOES,
  primeiroAcesso,
}: {
  telas?: readonly TelaRegistrada[];
  secoes?: readonly SecaoDeAjustes[];
  primeiroAcesso?: ReactNode;
}) {
  const produto = lerProduto();
  const { navegacao } = useCliente();
  const { dados } = useMinhaConta();
  useDiaDeHoje(dados?.fuso ?? null);
  const estrutura = (
    <Estrutura
      telas={telas}
      primeiroAcesso={primeiroAcesso}
      secoes={secoes}
      Rodape={RodapeDaConta}
      nome={produto.nome}
      marca={<Assinatura nome={produto.nome} endereco={produto.marca.assinatura} />}
      navegacao={navegacao}
    />
  );
  return (
    <FronteiraDoProvedor reserva={estrutura}>
      <ProvedorDeTarefas
        retomar={navegacao.endereco !== "/primeiro-acesso"}
        acoesExtras={ACOES_DAS_TAREFAS}
      >
        {estrutura}
      </ProvedorDeTarefas>
    </FronteiraDoProvedor>
  );
}
