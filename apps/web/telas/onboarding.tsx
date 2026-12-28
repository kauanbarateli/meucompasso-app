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
import { ENDERECOS } from "./enderecos.ts";
import {
  EtapaDaTela,
  type PortaDasContas,
  type Rascunho,
  useGravarRascunho,
} from "./onboarding-etapas.tsx";
import {
  antesDe,
  aoAvancar,
  aoPular,
  convidaAVoltar,
  depoisDe,
  type Etapa,
  etapasDaConta,
  type Tela,
  telaDeEntrada,
} from "./onboarding-regras.ts";
import "./onboarding.css";

export const ENDERECO_DA_CONFIGURACAO = "/primeiro-acesso";

/*
 * Só na memória da página, e some ao recarregar: nada que identifique a conta vai a
 * armazenamento, histórico ou endereço. Outra conta não herda nada daqui.
 */
/** Quem já passou pela configuração neste uso: o Painel não o puxa de volta. */
let contaNaConfiguracao: string | null = null;
/** Quem está a caminho de "Voltar de onde parou". */
let contaARetomar: string | null = null;

/** No Painel: quem abriu o aplicativo com a configuração pela metade é levado a ela, uma vez. */
export function ConviteParaRetomar() {
  const { dados: porta, navegacao, registroDeJanelas, segurarJanelas } = useCliente();
  const { dados } = useOnboarding();
  useEffect(() => {
    if (!dados || !convidaAVoltar(dados)) return;
    const levar = () => {
      const coberta = typeof segurarJanelas === "function" ? segurarJanelas() : segurarJanelas;
      // Quem está escrevendo termina antes: a mesma espera do aceite.
      if (contaNaConfiguracao === porta.conta || registroDeJanelas?.temTexto() || coberta) return;
      contaNaConfiguracao = porta.conta;
      contaARetomar = porta.conta;
      navegacao.irPara(ENDERECO_DA_CONFIGURACAO);
    };
    levar();
    return registroDeJanelas?.observar(levar);
  }, [dados, porta.conta, navegacao, registroDeJanelas, segurarJanelas]);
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
          // Quem não passou por ela neste uso vê antes o resumo; quem foi às contas volta à etapa.
          if (contaNaConfiguracao !== porta.conta && dados.current_step !== "contas")
            contaARetomar = porta.conta;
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
    simbolo: <Icone nome="permissao" />,
    titulo: "Só você abre o Cofre.",
    texto: "O Timbro, os perfis e a busca não têm acesso ao Cofre.",
  },
  contas: CONTAS_DO_PAINEL,
  revisao: FINAL_DO_PAINEL,
};

/** O que foi pulado não volta a ser gravado por quem sai mais adiante. */
const DO_RASCUNHO_PULADO: Partial<Record<Etapa, Rascunho>> = {
  perfil: { nome: undefined, preferido: undefined },
  painel: { blocos: undefined },
};

/** Só se monta no endereço dela: cada vinda escolhe a tela pelo que está na conta. */
export function Configuracao({
  marca,
  cofre,
  registros,
  contas,
  voltaAoApp,
  children,
}: {
  marca: ReactNode;
  /** A conta tem o Cofre liberado. Indefinido enquanto a casca não sabe. */
  cofre: boolean | undefined;
  /** Os blocos do Painel que esta casca registra. */
  registros: readonly BlocoDoPainel[];
  contas: PortaDasContas;
  /** No site, para quem criou a conta a partir do aplicativo: o que aparece ao sair. */
  voltaAoApp?: ReactNode;
  children: ReactNode;
}) {
  const { dados: porta, navegacao } = useCliente();
  const { desativadas } = useAreas();
  const { dados, erro, tentarDeNovo, salvar } = useOnboarding();
  // Lido uma vez, depois da primeira pintura: o serviço não sabe por onde a pessoa veio.
  const peloConvite = useRef<boolean | null>(null);
  const [tela, setTela] = useState<Tela | null>(null);
  const [naChegada, setNaChegada] = useState<Tela | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho>({});
  const [naoGravou, setNaoGravou] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [saiu, setSaiu] = useState(false);
  // Com o recorte da foto aberto, sair ou voltar a perderia.
  const [recortando, setRecortando] = useState(false);
  const abriuODia = useRef(false);
  const marcarConvite = useRef(false);
  const gravarRascunho = useGravarRascunho(rascunho, registros);
  const etapas = etapasDaConta({
    cofre: Boolean(cofre) && !desativadas.has("cofre"),
    contas: !desativadas.has("conexoes"),
  });
  // Um módulo desligado no meio do caminho leva à etapa seguinte.
  const vista =
    tela === null || tela === "retomar" || tela === "boas_vindas" || tela === "fim"
      ? tela
      : etapas.includes(tela)
        ? tela
        : depoisDe(tela, etapas);

  // A primeira tela fica: o que se grava depois não troca a tela por baixo de quem está nela.
  useEffect(() => {
    // Sem a resposta do Cofre, a etapa dele pareceria não existir.
    if (!dados || tela !== null || cofre === undefined) return;
    peloConvite.current ??= contaARetomar === porta.conta;
    contaARetomar = null;
    contaNaConfiguracao = porta.conta;
    const inicial = telaDeEntrada(dados, etapas, peloConvite.current);
    setTela(inicial);
    setNaChegada(inicial);
    if (inicial === "retomar") marcarConvite.current = true;
  }, [dados, tela, etapas, porta.conta, cofre]);

  // Sem conseguir marcar, tenta de novo quando a conta for lida ou gravada outra vez, sem alarme.
  // Na próxima abertura o convite volta e marca.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `salvar` muda a cada desenho, e a falha se repetiria sem parar.
  useEffect(() => {
    if (!marcarConvite.current || !dados) return;
    if (dados.resume_seen) marcarConvite.current = false;
    else void salvar({ resume_seen: true }).catch(() => {});
  }, [dados]);

  // Depois de "Abrir meu dia", o foco segue para o título da tela que aparece.
  useEffect(() => {
    if (!dados?.finished || !abriuODia.current) return;
    abriuODia.current = false;
    requestAnimationFrame(() => document.querySelector<HTMLElement>("h1")?.focus());
  }, [dados?.finished]);

  const sair = () => {
    contaNaConfiguracao = porta.conta;
    setRascunho({});
    if (voltaAoApp) setSaiu(true);
    // Sem recarregar: o que está só na memória continua valendo no Painel.
    else navegacao.irPara(ENDERECOS.painel);
  };
  /** Sair no meio grava antes o que foi escrito; sem conseguir, pergunta. */
  const deixarParaDepois = async () => {
    setOcupado(true);
    setSaindo(true);
    setNaoGravou(false);
    try {
      await gravarRascunho();
      sair();
    } catch {
      setNaoGravou(true);
    } finally {
      setOcupado(false);
      setSaindo(false);
    }
  };

  if (saiu) return voltaAoApp;

  // Sem registro ou já concluída, a estrutura segue como é.
  if (dados === null || dados?.finished) return children;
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
            <Botao variante="texto" onClick={sair}>
              Ir para o Painel
            </Botao>
          </TelaEstado>
        ) : (
          <TelaEstado
            titulo="Sua configuração"
            descricao="Abrindo de onde você parou."
            icone="sincronizando"
            andamento
          >
            {/* Quem não quer esperar o serviço sai daqui mesmo. */}
            <Botao variante="texto" onClick={sair}>
              Ir para o Painel
            </Botao>
          </TelaEstado>
        )}
      </main>
    );
  if (vista === "fim") return children;

  const progresso = dados;
  const etapa: Etapa = vista === "retomar" ? (telaDeEntrada(progresso, etapas) as Etapa) : vista;

  async function gravar(acao: () => Promise<void>) {
    setOcupado(true);
    setAviso(null);
    try {
      await acao();
      setNaoGravou(false);
    } catch (falha) {
      setAviso(falha instanceof Error ? falha.message : "Não foi possível guardar.");
      // Vale o que está na conta: a tela volta a ser escolhida por ele.
      if (falha instanceof MudouNoutroAparelho) {
        peloConvite.current = false;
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
      if (como === aoPular) setRascunho((atual) => ({ ...atual, ...DO_RASCUNHO_PULADO[etapa] }));
      setTela(mudanca.current_step);
    });
  const irPara = (destino: Etapa) => {
    setAviso(null);
    setNaoGravou(false);
    setTela(destino);
    // Recarregar volta para cá. Sem conseguir guardar, a tela troca do mesmo jeito.
    void salvar({ current_step: destino }).catch(() => {});
  };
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
      naChegada={naChegada}
      etapa={etapa}
      etapas={etapas}
      progresso={progresso}
      registros={registros}
      contas={contas}
      ocupado={ocupado}
      saindo={saindo}
      recortando={recortando}
      mudarRecortando={setRecortando}
      rascunho={rascunho}
      mudarRascunho={(parte) => setRascunho((atual) => ({ ...atual, ...parte }))}
      avancar={() => seguir(aoAvancar)}
      pular={() => seguir(aoPular)}
      irPara={irPara}
      sair={() => void deixarParaDepois()}
      abrirCofre={() =>
        void gravar(async () => {
          await salvar({ current_step: "cofre" });
          // Marcas fixas: dizem só para onde voltar; a situação vem da consulta do Cofre.
          window.location.assign(
            voltaAoApp ? "/cofre?origem=onboarding&de=app" : "/cofre?origem=onboarding",
          );
        })
      }
      terminar={() =>
        void gravar(async () => {
          abriuODia.current = true;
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
                  voltar: recortando ? undefined : () => irPara(antesDe(etapa, etapas)),
                  rotulo: `Etapa ${indice + 1} de ${etapas.length}`,
                  acao: recortando ? undefined : (
                    <Botao
                      variante="texto"
                      carregando={saindo}
                      disabled={ocupado && !saindo}
                      onClick={() => void deixarParaDepois()}
                    >
                      {saindo ? (
                        "Guardando…"
                      ) : (
                        <>
                          <Icone nome="relogio-leitura" tamanho={16} />
                          Continuar depois
                        </>
                      )}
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
          {naoGravou && (
            <div role="alert">
              <p>Não deu para guardar o que você escreveu. Se sair agora, isso se perde.</p>
              <div className="moldura-acoes">
                <Botao variante="contorno" onClick={() => setNaoGravou(false)}>
                  Ficar nesta etapa
                </Botao>
                <Botao variante="texto" onClick={sair}>
                  Sair sem guardar
                </Botao>
              </div>
            </div>
          )}
          {conteudo}
        </MolduraDaEntrada>
      )}
    />
  );
}
