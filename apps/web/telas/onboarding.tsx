"use client";

/**
 * O primeiro acesso, das boas-vindas à revisão, pelos quadros 102-26825 a 102-26861. As duas
 * cascas o põem em volta da estrutura do aplicativo: terminado, o que aparece é o que ela envolve.
 */
import { useCliente } from "@app/cliente/interface";
import {
  MolduraDaEntrada,
  MudouNoutroAparelho,
  type PainelDaEntrada,
  useOnboarding,
} from "@app/conta/interface";
import { type BlocoDoPainel, useAreas } from "@app/painel/interface";
import { Botao, Icone, TelaEstado } from "@app/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  EtapaDaTela,
  marcarIdaAoCofre,
  type PortaDasContas,
  type Rascunho,
} from "./onboarding-etapas.tsx";
import {
  antesDe,
  aoAvancar,
  aoPular,
  type Chegada,
  convidaAVoltar,
  depoisDe,
  type Etapa,
  etapasDaConta,
  type Tela,
  telaDeEntrada,
} from "./onboarding-regras.ts";
import "./onboarding.css";

export const ENDERECO_DA_CONFIGURACAO = "/primeiro-acesso";

const chaveDaJanela = (conta: string) => `configuracao:${conta}`;

/** O que esta janela já viu da configuração. Sem armazenamento, toda chegada é nova. */
function chegadaDe(conta: string): Chegada {
  try {
    const lida = window.sessionStorage.getItem(chaveDaJanela(conta));
    return lida === "convidada" || lida === "dentro" ? lida : "nova";
  } catch {
    return "nova";
  }
}
function guardarChegada(conta: string, chegada: Chegada) {
  try {
    window.sessionStorage.setItem(chaveDaJanela(conta), chegada);
  } catch {
    /* Janela sem armazenamento: o convite pode repetir, e nada se perde. */
  }
}

/** No Painel: quem abriu o aplicativo com a configuração pela metade é levado a ela, uma vez. */
export function ConviteParaRetomar() {
  const { dados: porta, navegacao } = useCliente();
  const { dados, salvar } = useOnboarding();
  useEffect(() => {
    if (!dados || !convidaAVoltar(dados, chegadaDe(porta.conta))) return;
    guardarChegada(porta.conta, "convidada");
    // Sem guardar, o convite vale do mesmo jeito: só pode repetir noutro dia.
    void salvar({ resume_seen: true })
      .catch(() => {})
      .then(() => navegacao.irPara(ENDERECO_DA_CONFIGURACAO));
  }, [dados, porta.conta, navegacao, salvar]);
  return null;
}

/** Em Ajustes: o caminho de volta para quem deixou a configuração para depois. */
export function RetomarEmAjustes() {
  const { dados: porta, navegacao } = useCliente();
  const { dados } = useOnboarding();
  if (!dados || dados.finished) return null;
  return (
    <div className="configuracao-em-ajustes">
      <p>Falta terminar a sua configuração inicial.</p>
      <Botao
        variante="contorno"
        onClick={() => {
          // Quem só foi até as contas volta direto à etapa; quem deixou para depois vê o resumo.
          if (chegadaDe(porta.conta) !== "dentro") guardarChegada(porta.conta, "convidada");
          navegacao.irPara(ENDERECO_DA_CONFIGURACAO);
        }}
      >
        Continuar a configuração
      </Botao>
    </div>
  );
}

const NOMES: Record<Etapa, string> = {
  boas_vindas: "Sua conta",
  perfil: "Seu perfil",
  painel: "Sua página inicial",
  cofre: "Seu Cofre",
  contas: "Suas contas",
  revisao: "Tudo pronto",
};

const CONTAS_DO_PAINEL = {
  personagem: "atento",
  titulo: "Uma conta de cada vez.",
  texto:
    "Você decide quais serviços consultar. Alterações exigem permissão separada e confirmação.",
} as const;
const FINAL_DO_PAINEL = {
  personagem: "radiante",
  titulo: "Seu primeiro dia começa aqui.",
  texto: "Abra o Painel para conferir seus blocos. Você pode reorganizar tudo quando quiser.",
} as const;

const PAINEL: Record<Exclude<Etapa, "boas_vindas">, PainelDaEntrada> = {
  perfil: {
    personagem: "tranquilo",
    titulo: "Como posso chamar você?",
    texto: "Você pode mudar seu nome e sua foto em Ajustes.",
  },
  painel: {
    personagem: "piscando",
    titulo: "Você escolhe o que aparece.",
    texto: "Troque de perfil no Painel. Seus projetos e suas anotações continuam no mesmo lugar.",
  },
  cofre: {
    personagem: "atento",
    simbolo: <Icone nome="permissao" tamanho={48} />,
    titulo: "Só você abre o Cofre.",
    texto: "O Timbro, os perfis e a busca não têm acesso ao Cofre.",
  },
  contas: CONTAS_DO_PAINEL,
  revisao: FINAL_DO_PAINEL,
};

export function Configuracao({
  marca,
  cofre,
  registros,
  contas,
  children,
}: {
  marca: ReactNode;
  /** A conta tem o Cofre liberado. */
  cofre: boolean;
  /** Os blocos do Painel que esta casca registra. */
  registros: readonly BlocoDoPainel[];
  contas: PortaDasContas;
  children: ReactNode;
}) {
  const { dados: porta, navegacao } = useCliente();
  const { desativadas } = useAreas();
  const { dados, erro, tentarDeNovo, salvar } = useOnboarding();
  // Lida depois da primeira pintura: o serviço não sabe o que esta janela já viu.
  const chegada = useRef<Chegada | null>(null);
  const [tela, setTela] = useState<Tela | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho>({});
  const etapas = etapasDaConta({
    cofre: cofre && !desativadas.has("cofre"),
    contas: !desativadas.has("conexoes"),
  });
  // Um módulo desligado no meio do caminho leva à etapa seguinte.
  const vista =
    tela === null || tela === "retomar" || tela === "boas_vindas" || tela === "fim"
      ? tela
      : etapas.includes(tela)
        ? tela
        : depoisDe(tela, etapas);
  const aqui = navegacao.endereco === ENDERECO_DA_CONFIGURACAO;

  // A primeira tela fica: o que se grava depois não troca a tela por baixo de quem está nela.
  useEffect(() => {
    if (!aqui || !dados || tela !== null) return;
    chegada.current ??= chegadaDe(porta.conta);
    const inicial = telaDeEntrada(dados, etapas, chegada.current);
    setTela(inicial);
    guardarChegada(porta.conta, "dentro");
    if (inicial === "retomar") void salvar({ resume_seen: true }).catch(() => {});
  }, [aqui, dados, tela, etapas, porta.conta, salvar]);

  // Sem registro ou já concluída, e nas outras telas do aplicativo, a estrutura segue como é.
  if (!aqui || dados === null || dados?.finished) return children;
  if (!dados || vista === null)
    return (
      <main>
        {erro && !dados ? (
          <TelaEstado
            titulo="Sua configuração"
            descricao="Não foi possível carregar. Nada foi perdido."
            icone="erro"
          >
            <Botao variante="contorno" onClick={tentarDeNovo}>
              Tentar de novo
            </Botao>
            <Botao variante="texto" onClick={() => navegacao.irPara("inicio")}>
              Ir para o Painel
            </Botao>
          </TelaEstado>
        ) : (
          <TelaEstado
            titulo="Sua configuração"
            descricao="Abrindo de onde você parou."
            icone="sincronizando"
            andamento
          />
        )}
      </main>
    );
  if (vista === "fim") return children;

  const progresso = dados;
  const etapa: Etapa =
    vista === "retomar" ? (telaDeEntrada(progresso, etapas, "dentro") as Etapa) : vista;

  async function gravar(acao: () => Promise<void>) {
    setOcupado(true);
    setAviso(null);
    try {
      await acao();
    } catch (falha) {
      setAviso(falha instanceof Error ? falha.message : "Não foi possível guardar.");
      // Vale o que está na conta: a tela volta a ser escolhida por ele.
      if (falha instanceof MudouNoutroAparelho) {
        chegada.current = "dentro";
        setTela(null);
      }
    } finally {
      setOcupado(false);
    }
  }
  const seguir = (como: typeof aoAvancar) =>
    void gravar(async () => {
      const mudanca = como(progresso, etapa, etapas);
      await salvar(mudanca);
      setTela(mudanca.current_step);
    });
  const irPara = (destino: Etapa) => {
    setAviso(null);
    setTela(destino);
    // Recarregar volta para cá. Sem conseguir guardar, a tela troca do mesmo jeito.
    void salvar({ current_step: destino }).catch(() => {});
  };
  const sair = () => navegacao.irPara("inicio");

  const indice = etapa === "boas_vindas" ? 0 : etapas.indexOf(etapa);
  const feitas = new Set(progresso.completed_steps);
  const passos = (["boas_vindas", ...etapas] as Etapa[]).map((id) => ({
    id,
    nome: NOMES[id],
    situacao:
      id === etapa
        ? ("atual" as const)
        : id === "boas_vindas" || feitas.has(id)
          ? ("feito" as const)
          : ("falta" as const),
  }));

  return (
    <EtapaDaTela
      vista={vista}
      etapa={etapa}
      etapas={etapas}
      progresso={progresso}
      registros={registros}
      contas={contas}
      ocupado={ocupado}
      rascunho={rascunho}
      mudarRascunho={(parte) => setRascunho((atual) => ({ ...atual, ...parte }))}
      avancar={() => seguir(aoAvancar)}
      pular={() => seguir(aoPular)}
      irPara={irPara}
      sair={sair}
      abrirCofre={() =>
        void gravar(async () => {
          await salvar({ current_step: "cofre" });
          marcarIdaAoCofre(porta.conta, true);
          // A marca fixa só diz para onde voltar; a situação vem da consulta do Cofre.
          window.location.assign("/cofre?origem=onboarding");
        })
      }
      terminar={() =>
        void gravar(async () => {
          await salvar({
            current_step: "revisao",
            completed_steps: aoAvancar(progresso, "revisao", etapas).completed_steps,
            finished: true,
          });
        })
      }
      moldura={({ titulo, explicacao, conteudo }) => (
        <MolduraDaEntrada
          marca={marca}
          painel={
            etapa === "boas_vindas"
              ? { personagem: "sorrindo", destaque: true }
              : { ...PAINEL[etapa], passos }
          }
          {...(etapa === "boas_vindas"
            ? {}
            : {
                topo: {
                  voltar: () => irPara(antesDe(etapa, etapas)),
                  rotulo: `Etapa ${indice + 1} de ${etapas.length}`,
                  acao: (
                    <Botao variante="texto" disabled={ocupado} onClick={sair}>
                      <Icone nome="relogio-leitura" tamanho={16} />
                      Continuar depois
                    </Botao>
                  ),
                },
                progresso: { atual: indice + 1, total: etapas.length },
              })}
          titulo={titulo}
          explicacao={explicacao}
          chave={vista}
        >
          {aviso && <p role="alert">{aviso}</p>}
          {conteudo}
        </MolduraDaEntrada>
      )}
    />
  );
}
