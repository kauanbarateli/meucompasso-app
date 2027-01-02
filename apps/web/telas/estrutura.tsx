"use client";

import { ProvedorDeAcoesDaAgenda } from "@app/agenda/interface";

import { AssistenteFlutuante } from "@app/assistente/interface";
import { lerProduto } from "@app/base/produto";
import { Busca } from "@app/busca/interface";
import { ProvedorDeCaptura } from "@app/captura/interface";
import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";
import { useCliente, useDiaDeHoje } from "@app/cliente/interface";
import { RodapeDaConta, useMinhaConta } from "@app/conta/interface";
import {
  Estrutura,
  type SecaoDeAjustes,
  type TelaRegistrada,
  useAreas,
} from "@app/painel/interface";
import { ProvedorDeTarefas } from "@app/tarefas/interface";
import { ProvedorDaAcaoDoCabecalho, TelaEstado } from "@app/ui";
import { Component, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { paginaTemNonce } from "../nonce-da-pagina.ts";
import { ACOES_DA_AGENDA } from "./acoes-da-agenda.tsx";
import { AvisoDoCofreDeTeste } from "./ambiente-de-uso.tsx";
import { DESTINOS_NA_TELA } from "./destinos-na-tela.ts";
import { ENDERECOS } from "./enderecos.ts";
import { menuSection } from "./menu-ajustes.tsx";
import { ProvedorDoMenu } from "./menu-estado.tsx";
import { MenuDaCasca, telasDaEstrutura } from "./menu-lateral.tsx";
import {
  ACOES_DA_BARRA_DE_TAREFAS,
  ACOES_DAS_TAREFAS,
  BLOCOS,
  CAPTURAS,
  COLUNA_DAS_TAREFAS,
  janelaDaOrigem,
  SECOES,
  SinoDaCasca,
  TELAS,
  useComandosDaCasca,
} from "./painel.ts";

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

const TelaDoCofre = lazy(() =>
  import("@app/cofre/interface").then(({ TelaDoCofre }) => ({ default: TelaDoCofre })),
);

/** Só quem veio da configuração tem o caminho de volta. As duas marcas são fixas. */
function voltaAConfiguracao() {
  const marcas = new URLSearchParams(window.location.search);
  if (marcas.get("origem") !== "onboarding") return undefined;
  const destino = marcas.get("de") === "app" ? "/primeiro-acesso?origem=app" : "/primeiro-acesso";
  return () => window.location.assign(destino);
}

function CofreSobDemanda() {
  const [aberta, setAberta] = useState<boolean>();
  // A primeira pintura avisa que está carregando. Só mostra ações quando já podem responder.
  useEffect(() => {
    setAberta(window.location.pathname === "/cofre" && paginaTemNonce());
  }, []);
  if (aberta === false) return null;
  const espera = (
    <TelaEstado
      titulo="Abrindo o Cofre"
      descricao="Lendo a configuração."
      icone="sincronizando"
      andamento
    />
  );
  return aberta ? (
    <Suspense fallback={espera}>
      <AvisoDoCofreDeTeste />
      <TelaDoCofre voltarAoOnboarding={voltaAConfiguracao()} />
    </Suspense>
  ) : (
    espera
  );
}

const ICONES_NA_BUSCA = {
  tarefa: "tarefas",
  nota: "nota",
  projeto: "pastas",
  obra: "biblioteca",
} as const;

const COFRE: TelaRegistrada = {
  id: "cofre",
  titulo: "Cofre",
  endereco: "/cofre",
  icone: "permissao",
  Tela: CofreSobDemanda,
};

/** Liga as telas registradas às portas fornecidas pela casca. */
export function EstruturaDaCasca({
  telas = TELAS,
  secoes = SECOES,
  primeiroAcesso,
  abrirCofre,
}: {
  telas?: readonly TelaRegistrada[];
  secoes?: readonly SecaoDeAjustes[];
  primeiroAcesso?: ReactNode;
  abrirCofre?: boolean;
}) {
  const produto = lerProduto();
  const { navegacao } = useCliente();
  const { dados } = useMinhaConta();
  useDiaDeHoje(dados?.fuso ?? null);
  const { desativadas } = useAreas();
  const comandos = useComandosDaCasca(telas);
  const semCaptura = desativadas.has("captura");
  const aceitaAssistente =
    !desativadas.has("assistente") &&
    [...telas, CAPTURAS].some(
      (tela) => tela.endereco === navegacao.endereco && tela.aceitaAssistente === true,
    );
  const nasCapturas = navegacao.endereco === ENDERECOS.capturas;
  const comCofre = abrirCofre ? [...telas, COFRE] : telas;
  const estrutura = (
    <ProvedorDaAcaoDoCabecalho acao={<SinoDaCasca />}>
      <ProvedorDoMenu telas={[...comCofre, CAPTURAS]}>
        <Estrutura
          telas={telasDaEstrutura(nasCapturas ? [...comCofre, CAPTURAS] : comCofre)}
          primeiroAcesso={primeiroAcesso}
          secoes={[...secoes, menuSection]}
          blocosDosAjustes={BLOCOS}
          Rodape={RodapeDaConta}
          nome={produto.nome}
          marca={<MenuDaCasca />}
          navegacao={navegacao}
          busca={<Busca icones={ICONES_NA_BUSCA} comandos={comandos} />}
        />
      </ProvedorDoMenu>
    </ProvedorDaAcaoDoCabecalho>
  );
  return (
    <FronteiraDoProvedor reserva={estrutura}>
      <ProvedorDeAcoesDaAgenda acoes={ACOES_DA_AGENDA}>
        <ProvedorDeTarefas
          retomar={navegacao.endereco !== "/primeiro-acesso"}
          acoesExtras={ACOES_DAS_TAREFAS}
          acoesDaBarra={ACOES_DA_BARRA_DE_TAREFAS}
          colunaExtra={COLUNA_DAS_TAREFAS}
        >
          <ProvedorDeCaptura
            destinos={DESTINOS_NA_TELA}
            // O Painel e Capturas têm o botão no cabeçalho; no Cofre ele não entra.
            flutuante={
              !semCaptura &&
              ![ENDERECOS.painel, ENDERECOS.capturas, "/cofre", "/primeiro-acesso"].includes(
                navegacao.endereco,
              )
            }
          >
            {estrutura}
            {aceitaAssistente && (
              <AssistenteFlutuante
                janelaDaOrigem={janelaDaOrigem}
                projetoDaTarefa={COLUNA_DAS_TAREFAS}
              />
            )}
          </ProvedorDeCaptura>
        </ProvedorDeTarefas>
      </ProvedorDeAcoesDaAgenda>
    </FronteiraDoProvedor>
  );
}
