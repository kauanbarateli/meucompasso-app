/** O que o Mac entrega às telas: dados pela ponte, navegação, relógio e o estado da conexão. */

import {
  type EscritaDaAgendaNoMac,
  ProvedorDaAgendaNoMac,
  ProvedorDeAcoesDaAgenda,
} from "@app/agenda/interface";
import { AssistenteFlutuante } from "@app/assistente/interface";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { lerProduto } from "@app/base/produto";
import type { Instante } from "@app/base/tempo";
import { Busca, type ItemDoMenu } from "@app/busca/interface";
import { ProvedorDeCaptura } from "@app/captura/interface";
import { FalhaDeDados } from "@app/cliente/dados";
import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";
import {
  type Cliente,
  criarRegistroDeJanelas,
  navegarSemAvisoDeRascunho,
  ProvedorDoCliente,
  useCliente,
  useDiaDeHoje,
  useHistoricoDaJanela,
} from "@app/cliente/interface";
import {
  type Acesso,
  abrirDadosDoMac,
  acessoDoMac,
  type CanalDaPonte,
  canalDoApp,
  canalEmLote,
  type FalhaDaPonte,
  type PortaDeDadosDoMac,
} from "@app/cliente/mac";
import { TelaDoCofre, useCofreLiberado, useCofreRespondeu } from "@app/cofre/interface";
import { respostaDaPreferenciaDoMenu } from "@app/conta/contrato";
import {
  ConfirmacaoNoNavegador,
  type DadosDaEntrada,
  FormularioDaEntrada,
  GerenteDaTransparenciaDoMac,
  RodapeDaConta,
  SemEnvioDeEmail,
  useMinhaConta,
  usePreferenciaDoMenu,
} from "@app/conta/interface";
import { type EscritaDeHabitosNoMac, ProvedorDeHabitosNoMac } from "@app/habitos/interface";
import {
  Estrutura,
  type ReferenciaDaLeitura,
  type SecaoDeAjustes,
  type TelaRegistrada,
  useAreas,
} from "@app/painel/interface";
import {
  type EscritaDeTarefasNoPainel,
  esquecerEnvios,
  ProvedorDeTarefas,
} from "@app/tarefas/interface";
import {
  avisoSemServico,
  Botao,
  COMO_LIGAR,
  focarTitulo,
  ProvedorDaAcaoDoCabecalho,
  servicoDesteMac,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import {
  Component,
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Assinatura } from "../../web/telas/assinatura.tsx";
import { menuSection } from "../../web/telas/menu-ajustes.tsx";
import { ProvedorDoMenu } from "../../web/telas/menu-estado.tsx";
import { MenuDaCasca, telasDaEstrutura } from "../../web/telas/menu-lateral.tsx";
import { Configuracao, ConviteParaRetomar } from "../../web/telas/onboarding.tsx";
import type { PortaDasContas } from "../../web/telas/onboarding-etapas.tsx";
import { PrimeiroAcesso } from "../../web/telas/primeiro-acesso.tsx";
import { ACOES_DA_AGENDA } from "./acoes-da-agenda.tsx";
import { ligarAgendaAoMotor } from "./agenda-do-motor.ts";
import { AvisoDeAtualizacao } from "./atualizacao.tsx";
import { AvisoDaCopia, MOTIVO_EDICAO_SEM_INTERNET, MotivoDaRestricao } from "./aviso-da-copia.tsx";
import { criarProcuraNaCopia, type ProcuraNaCopia } from "./busca-local.ts";
import { CapaDoMac } from "./capa.tsx";
import { ligarCapturaAoMotor } from "./captura-do-motor.ts";
import { capturaNativa } from "./captura-nativa.ts";
import { ligarContaAoMotor } from "./conta-do-motor.ts";
import { atenderComACopiaTrancada } from "./copia-trancada.ts";
import {
  canalComCopia,
  guardarMenuNaCopia,
  lerAreasDaCopia,
  lerMenuDaCopia,
  useSituacaoDaCopia,
} from "./dados-do-painel.ts";
import { DESTINOS_DA_CAPTURA } from "./destinos-da-captura.ts";
import { EnviosDoMac } from "./drive.tsx";
import {
  avisoDe,
  BotaoDoNavegador,
  Entrada,
  noPainel,
  recusar,
  TextosParaLer,
} from "./entrada.tsx";
import type { EnvioNaTela } from "./envio.ts";
import { ligarEstudosAoMotor } from "./estudos-do-motor.ts";
import { useDevolverFoco, useFocoNoTitulo } from "./foco.ts";
import { ligarHabitosAoMotor } from "./habitos-do-motor.ts";
import { IndicadorDoEnvio } from "./indicador-do-envio.tsx";
import { ligarNotasAoMotor } from "./notas-do-motor.ts";
import {
  ACOES_DA_BARRA_DE_TAREFAS,
  ACOES_DAS_TAREFAS,
  BLOCOS,
  CAPTURAS,
  COLUNA_DAS_TAREFAS,
  enderecoDoItem,
  janelaDaOrigem,
  ProvedorDaReferenciaDoPainel,
  SECOES,
  SinoDaCasca,
  TELAS,
  useComandosDaCasca,
} from "./painel.tsx";
import { ligarPainelAoMotor } from "./painel-do-motor.ts";
import { ligarPlanosAoMotor } from "./planos-do-motor.ts";
import { ligarProjetosAoMotor } from "./projetos-do-motor.ts";
import { relogioDoServico } from "./relogio.ts";
import { resumoDaBarra } from "./resumo-da-barra.ts";
import { TelaDeSaida } from "./saida.tsx";
import { SalvarImpedido } from "./salvar-impedido.tsx";
import { ligarTarefasAoMotor } from "./tarefas-do-motor.ts";
import "./casca.css";

const relogio = relogioDoServico();
/** Os comandos da tela vão para o menu do Mac. Sem app por baixo, não há menu a montar. */
const publicarNoMenu = (commands: readonly ItemDoMenu[]) =>
  void canalDoApp()
    .postMessage({ contract: "ponte-mac/v1", type: "comandos", commands })
    .catch(() => {});
const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => {
    crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
  },
});

const VOLTA_COM_A_CONEXAO = "O que depende do serviço volta quando a conexão voltar.";

/** As falhas que valem para o app inteiro. As demais ficam com a tela que pediu. */
function situacao(falha: FalhaDaPonte | null) {
  switch (falha?.codigo) {
    case "sem_internet":
      return {
        titulo: tituloSemServico("Sem internet"),
        descricao: servicoDesteMac() ? COMO_LIGAR : VOLTA_COM_A_CONEXAO,
      };
    case "app_desatualizado":
      return { titulo: "Atualize o app", descricao: falha.mensagem };
    default:
      return null;
  }
}

/** Mudar de tela troca só o endereço: o pacote responde a mesma página em qualquer um. */
function navegacao(estaCoberta: () => boolean): Cliente["navegacao"] {
  let naTela = location.pathname;
  return {
    endereco: naTela,
    irPara(destino) {
      if (!destino.startsWith("/")) navegarSemAvisoDeRascunho(() => location.assign("/"));
      // O Cofre tem uma página própria para descartar a configuração ao sair.
      else if (destino === "/cofre" || naTela === "/cofre")
        navegarSemAvisoDeRascunho(() => location.assign(destino));
      else {
        history.pushState(null, "", destino);
        naTela = destino;
      }
    },
    observar(aoMudar) {
      const atualizar = () => {
        // Coberta e sem janela aberta, Voltar também não troca a tela por baixo do aviso.
        if (estaCoberta()) history.pushState(null, "", naTela);
        else {
          naTela = location.pathname;
          aoMudar(naTela);
        }
      };
      window.addEventListener("popstate", atualizar);
      return () => window.removeEventListener("popstate", atualizar);
    },
  };
}

/** Recarrega do começo: nada da conta que estava na tela fica em memória. */
function sairDaPagina() {
  esquecerEnvios();
  navegarSemAvisoDeRascunho(() => location.assign("/"));
}

/**
 * Cobre a tela sem desmontá-la: o que está escrito continua ali. A tecla Escape não a fecha, a
 * não ser que quem a abriu diga o que fazer com a tecla.
 */
function Cobertura({
  rotulo,
  className,
  aoEscapar,
  children,
}: {
  rotulo: string;
  className: string;
  aoEscapar?: (() => void) | undefined;
  children: ReactNode;
}) {
  const janela = useRef<HTMLDialogElement>(null);
  const abrir = () => {
    if (janela.current && !janela.current.open) {
      const atual = document.activeElement;
      if (atual instanceof HTMLElement && atual.closest("[data-sem-retorno-de-foco]")) atual.blur();
      janela.current.showModal();
    }
  };
  useEffect(() => {
    abrir();
    // Coberta, a tecla Escape não age: ela fecharia a janela de baixo, e o texto com ela.
    const segurar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      evento.preventDefault();
      evento.stopPropagation();
      aoEscapar?.();
    };
    window.addEventListener("keydown", segurar, true);
    return () => window.removeEventListener("keydown", segurar, true);
  });
  return (
    <dialog
      ref={janela}
      aria-label={rotulo}
      className={`bloco casca-cobertura ${className}`}
      onCancel={(evento) => evento.preventDefault()}
      onClose={abrir}
    >
      {children}
    </dialog>
  );
}

/**
 * Sessão recusada cobre a tela sem descartar o que está escrito, e a pessoa entra de novo dali,
 * com a senha ou pelo navegador: a página não recarrega nem troca. Quem confirma que voltou é uma
 * resposta do serviço, e o app só responde à conta a que a tela está presa. Entrando outra conta,
 * o app descarta a página inteira.
 */
function AvisoDaSessao({
  semContato,
  conferir,
  sair,
}: {
  semContato: boolean;
  conferir: () => Promise<unknown>;
  sair: () => void;
}) {
  const [esperando, setEsperando] = useState(false);
  const [motivo, setMotivo] = useState<string | null>(null);
  const acontecido = useRef<HTMLParagraphElement>(null);
  const enviando = useRef(false);
  const cancelarEnvio = () => void acesso.cancelar().catch(() => {});
  // Saindo da cobertura com a senha a caminho, o pedido deixa de valer.
  useEffect(
    () => () => {
      if (enviando.current) void acesso.cancelar().catch(() => {});
    },
    [],
  );
  // O foco vai ao que aconteceu, e não a um campo: quem estava digitando não escreve no
  // formulário sem ver.
  useEffect(() => {
    if (acontecido.current) focarTitulo(acontecido.current);
  }, []);

  const seguir = useCallback(
    async (lido: Acesso) => {
      setEsperando(lido.situacao === "entrando");
      if (lido.situacao === "entrando") return;
      if (lido.aviso) return setMotivo(avisoDe(lido.aviso));
      if (!noPainel(lido)) return setMotivo("A entrada não terminou.");
      await conferir().catch((falha: unknown) =>
        setMotivo(falha instanceof FalhaDeDados ? falha.message : avisoDe("falhou")),
      );
    },
    [conferir],
  );
  // A volta do navegador acontece fora da página: ela pergunta até saber.
  useEffect(() => {
    if (!esperando) return;
    const relogio = setInterval(() => void acesso.situacao().then(seguir, () => {}), 1_000);
    return () => clearInterval(relogio);
  }, [esperando, seguir]);

  function tentarDeNovo() {
    setMotivo(null);
    void conferir().catch(() => setMotivo("Ainda sem resposta do serviço."));
  }
  function entrarPeloNavegador() {
    setMotivo(null);
    void acesso.entrar().then(seguir, () => setMotivo(avisoDe("falhou")));
  }
  async function entrarComSenha(dados: DadosDaEntrada) {
    setMotivo(null);
    enviando.current = true;
    const resposta = await acesso.entrarComSenha(dados).finally(() => {
      enviando.current = false;
    });
    if (resposta.recusa) throw recusar(resposta.recusa);
    // Sem recusa e sem entrada, a pessoa cancelou. Com a sessão de volta, a cobertura sai; se a
    // conferência não passar, o motivo aparece. Nos dois casos o formulário volta a valer.
    if (noPainel(resposta.acesso) || resposta.acesso.aviso) await seguir(resposta.acesso);
    return "desistiu" as const;
  }
  function cancelar() {
    void acesso.cancelar().then(
      (lido) => {
        // Se a entrada terminou antes do pedido de cancelar, ela vale, e não há o que avisar.
        if (noPainel(lido) && !lido.aviso) return void seguir(lido);
        setEsperando(false);
        setMotivo("Você cancelou a entrada.");
      },
      () => setMotivo(avisoDe("falhou")),
    );
  }

  return (
    <Cobertura rotulo="Acesso à conta" className="casca-sem-sessao casca-entrar-de-novo">
      <p ref={acontecido}>
        {semContato
          ? avisoSemServico("Conecte à internet para continuar.")
          : "A sessão acabou. Entre de novo para continuar."}
      </p>
      {esperando ? (
        <p role="status">Continue no navegador. Esta tela espera a entrada.</p>
      ) : (
        motivo && <p role="alert">{motivo}</p>
      )}
      {semContato ? (
        <Botao onClick={tentarDeNovo}>Tentar de novo</Botao>
      ) : esperando ? (
        <Botao onClick={cancelar}>Cancelar</Botao>
      ) : (
        <>
          <BotaoDoNavegador onClick={entrarPeloNavegador} />
          <FormularioDaEntrada
            prefixo="sessao-"
            entrar={entrarComSenha}
            documentos={
              <TextosParaLer abrir={(nome) => void acesso.abrirDocumento(nome).catch(() => {})} />
            }
            apagarAoEnviar
            cancelar={cancelarEnvio}
          />
        </>
      )}
      <Botao variante="contorno" onClick={sair}>
        Sair desta página
      </Botao>
      <p>Ao sair desta página, ou entrar com outra conta, o que não foi salvo se perde.</p>
    </Cobertura>
  );
}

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

export interface TelasDaCasca {
  telas?: readonly TelaRegistrada[];
  secoes?: readonly SecaoDeAjustes[];
  comFilaDeTarefas?: boolean;
}

const COFRE: TelaRegistrada = {
  id: "cofre",
  titulo: "Cofre",
  endereco: "/cofre",
  icone: "permissao",
  Tela: () => (location.pathname === "/cofre" ? <CofreNoMac /> : null),
};

/**
 * Com o serviço neste Mac, o ambiente é o de uso, e o Cofre ainda não passou pela revisão: o mesmo
 * aviso que o navegador mostra lá.
 */
function CofreNoMac() {
  return (
    <>
      {servicoDesteMac() && (
        <p className="aviso-do-cofre-de-teste" role="note">
          Só para teste. Não guarde senha de verdade ainda.
        </p>
      )}
      <TelaDoCofre
        voltarAoOnboarding={
          new URLSearchParams(window.location.search).get("origem") === "onboarding"
            ? () => window.location.assign("/primeiro-acesso")
            : undefined
        }
      />
    </>
  );
}

/** A fila é coisa só deste app: chega ao rodapé do menu sem passar pelo Painel. */
const ContextoDoEnvio = createContext<EnvioNaTela | undefined>(undefined);

function RodapeDoMac(props: ComponentProps<typeof RodapeDaConta>) {
  const envio = useContext(ContextoDoEnvio);
  return (
    <div className="casca-rodape">
      {envio && <IndicadorDoEnvio envio={envio} />}
      <RodapeDaConta {...props} />
    </div>
  );
}

const ICONES_NA_BUSCA = {
  tarefa: "tarefas",
  nota: "nota",
  projeto: "pastas",
  obra: "biblioteca",
} as const;

/** No app, conectar é no navegador do sistema; ao voltar à janela, a lista se atualiza. */
const CONTAS_NO_NAVEGADOR: PortaDasContas = {
  abrir: () => acessoDoMac(canalDoApp()).abrirConexoes(),
};

/** A mesma estrutura do navegador, com as telas registradas aqui. */
function Telas({
  telas = TELAS,
  secoes = SECOES,
  somenteLeitura,
  esconderAssistente = false,
  escrita,
  escritaDosHabitos,
  escritaDaAgenda,
  procuraNaCopia,
}: TelasDaCasca & {
  somenteLeitura: boolean;
  esconderAssistente?: boolean;
  procuraNaCopia?: ProcuraNaCopia | undefined;
  escrita?: EscritaDeTarefasNoPainel | undefined;
  escritaDosHabitos?: EscritaDeHabitosNoMac | undefined;
  escritaDaAgenda?: EscritaDaAgendaNoMac | undefined;
}) {
  const produto = lerProduto();
  const { navegacao } = useCliente();
  const { dados } = useMinhaConta();
  const { desativadas, ligada } = useAreas();
  // Fora da conta, ou desativado pela pessoa, o Cofre não tem o que responder: nem se pergunta.
  const cofreNaConta = ligada("cofre");
  const cofre = useCofreLiberado(cofreNaConta === true);
  // Antes da resposta, ou da falha, não se sabe se a etapa do Cofre existe.
  const situacaoChegou = useCofreRespondeu(cofreNaConta === true);
  const cofreRespondeu = cofreNaConta === false || situacaoChegou;
  useDiaDeHoje(dados?.fuso ?? null);
  const semCaptura = desativadas.has("captura");
  const comandos = useComandosDaCasca(telas);
  const aceitaAssistente =
    !esconderAssistente &&
    !desativadas.has("assistente") &&
    [...telas, CAPTURAS].some(
      (tela) => tela.endereco === navegacao.endereco && tela.aceitaAssistente === true,
    );
  const procurarNoAparelho = useMemo(
    () =>
      procuraNaCopia &&
      ((termo: string, grupo: string | null) => procuraNaCopia(termo, grupo, desativadas)),
    [procuraNaCopia, desativadas],
  );
  if (location.pathname === "/cofre" && !cofre) {
    return (
      <main className="painel">
        <CofreNoMac />
      </main>
    );
  }
  const marca = <Assinatura nome={produto.nome} endereco={produto.marca.assinatura} />;
  const estrutura = (
    <ProvedorDaAcaoDoCabecalho acao={<SinoDaCasca />}>
      <ProvedorDoMenu telas={[...telas, ...(cofre ? [COFRE] : []), CAPTURAS]}>
        <Estrutura
          telas={telasDaEstrutura([
            ...telas,
            ...(cofre ? [COFRE] : []),
            // Aberta pelo Painel: entra no menu só enquanto se está nela.
            ...(navegacao.endereco === CAPTURAS.endereco ? [CAPTURAS] : []),
          ])}
          secoes={[...secoes, menuSection]}
          blocosDosAjustes={BLOCOS}
          Rodape={RodapeDoMac}
          nome={produto.nome}
          marca={<MenuDaCasca />}
          navegacao={navegacao}
          primeiroAcesso={<PrimeiroAcesso blocos={BLOCOS} enderecoDoItem={enderecoDoItem} />}
          busca={
            <Busca
              icones={ICONES_NA_BUSCA}
              comandos={comandos}
              publicarNoMenu={publicarNoMenu}
              soAbreNoGesto
              {...(procurarNoAparelho && { procurarNoAparelho })}
            />
          }
        />
      </ProvedorDoMenu>
    </ProvedorDaAcaoDoCabecalho>
  );
  return (
    <ConfirmacaoNoNavegador value={abrirConfirmacaoDeEmail}>
      <FronteiraDoProvedor reserva={estrutura}>
        <ProvedorDeAcoesDaAgenda acoes={ACOES_DA_AGENDA}>
          <ProvedorDaAgendaNoMac
            escrita={escritaDaAgenda}
            semInternet={somenteLeitura}
            autorizarNoNavegador={() => acessoDoMac(canalDoApp()).abrirAgendaGoogle()}
          >
            <ProvedorDeHabitosNoMac escrita={escritaDosHabitos} semInternet={somenteLeitura}>
              <ProvedorDeTarefas
                retomar={navegacao.endereco !== "/primeiro-acesso"}
                somenteLeitura={somenteLeitura}
                escrita={escrita}
                motivoIndisponivel={somenteLeitura ? MOTIVO_EDICAO_SEM_INTERNET : undefined}
                acoesExtras={ACOES_DAS_TAREFAS}
                colunaExtra={COLUNA_DAS_TAREFAS}
                acoesDaBarra={ACOES_DA_BARRA_DE_TAREFAS}
              >
                {navegacao.endereco === "/" && <ConviteParaRetomar />}
                {navegacao.endereco === "/primeiro-acesso" ? (
                  <Configuracao
                    marca={marca}
                    cofre={cofreRespondeu ? cofre : undefined}
                    registros={BLOCOS}
                    contas={CONTAS_NO_NAVEGADOR}
                  >
                    {estrutura}
                  </Configuracao>
                ) : (
                  <ProvedorDeCaptura
                    destinos={DESTINOS_DA_CAPTURA}
                    flutuante={
                      !semCaptura &&
                      !["/", CAPTURAS.endereco, "/cofre"].includes(navegacao.endereco)
                    }
                  >
                    {estrutura}
                    {aceitaAssistente && (
                      <AssistenteFlutuante
                        semInternet={somenteLeitura}
                        janelaDaOrigem={janelaDaOrigem}
                        projetoDaTarefa={COLUNA_DAS_TAREFAS}
                      />
                    )}
                  </ProvedorDeCaptura>
                )}
              </ProvedorDeTarefas>
            </ProvedorDeHabitosNoMac>
          </ProvedorDaAgendaNoMac>
        </ProvedorDeAcoesDaAgenda>
      </FronteiraDoProvedor>
    </ConfirmacaoNoNavegador>
  );
}

const acesso = acessoDoMac(canalDoApp());
const abrirConfirmacaoDeEmail = () => acesso.abrirConfirmacaoDeEmail();

/**
 * Pergunta ao serviço se há envio de e-mail, e de novo quando a internet volta. Sem resposta, as
 * telas seguem como se houvesse.
 */
function ComOEnvioDeEmail({ children }: { children: ReactNode }) {
  const [semEnvio, saber] = useState(false);
  useEffect(() => {
    const perguntar = () =>
      void acesso.opcoesDaEntrada().then(
        (lido) => {
          if (!lido.recusa) saber(Boolean(lido.semEnvio));
        },
        () => {},
      );
    perguntar();
    window.addEventListener("online", perguntar);
    return () => window.removeEventListener("online", perguntar);
  }, []);
  return <SemEnvioDeEmail value={semEnvio}>{children}</SemEnvioDeEmail>;
}

/** Com o app ligado a uma conta, quem manda é o Painel; fora disso, a entrada. */

export function CascaDoMac(registro: TelasDaCasca) {
  const [atual, setAtual] = useState<Acesso | null>(null);
  useEffect(() => {
    let montado = true;
    void acesso
      .situacao()
      // Sem resposta do app sobre o acesso, a tela segue e as falhas dos dados falam.
      .catch((): Acesso => ({ situacao: "automatico" }))
      .then((lido) => montado && setAtual(lido));
    return () => {
      montado = false;
    };
  }, []);

  if (!atual) return null;
  return noPainel(atual) ? (
    <ComOEnvioDeEmail>
      <Aplicacao {...registro} pelaEntrada={atual.situacao === "conectado"} />
    </ComOEnvioDeEmail>
  ) : (
    <Entrada acesso={atual} aoMudar={setAtual} porta={acesso} />
  );
}

/** A versão nova da política só se aceita no navegador: o app cobre a tela e espera. */
function Aceite({
  conferir,
  aviso,
  cancelar,
}: {
  conferir: () => void;
  aviso: string | null;
  cancelar?: () => void;
}) {
  const titulo = "Há um texto novo para aceitar";
  const tela = useFocoNoTitulo(titulo);
  return (
    <Cobertura rotulo={titulo} className="casca-aceite" aoEscapar={cancelar}>
      <section ref={tela}>
        <TelaEstado
          titulo={titulo}
          descricao="Leia e aceite no navegador para continuar. Nada foi apagado."
        >
          <Botao onClick={() => void acesso.abrirAceite().catch(() => {})}>
            Abrir o aceite no navegador
          </Botao>
          <Botao variante="contorno" onClick={conferir}>
            Já aceitei
          </Botao>
          {cancelar && (
            <Botao variante="texto" onClick={cancelar}>
              Cancelar
            </Botao>
          )}
          {aviso && <p role="status">{aviso}</p>}
        </TelaEstado>
      </section>
    </Cobertura>
  );
}

/** O que cobre a tela agora. Os dois motivos podem valer ao mesmo tempo. */
/**
 * O aceite aberto a pedido, pelo link que uma janela deixa depois de um envio recusado. Fica por
 * cima dela, sem trocar de documento, e ocupa uma entrada do histórico: Voltar, Escape e Cancelar
 * devolvem ao rascunho. Confirmado o aceite, fecha sozinho.
 */
function LeituraDoAceite({
  conferir,
  aviso,
  confirmacoes,
  aoFechar,
}: {
  conferir: () => void;
  aviso: string | null;
  confirmacoes: number;
  aoFechar: () => void;
}) {
  const fechar = useHistoricoDaJanela({ aoFechar });
  const [aoAbrir] = useState(confirmacoes);
  useEffect(() => {
    if (confirmacoes !== aoAbrir) fechar();
  }, [confirmacoes, aoAbrir, fechar]);
  useDevolverFoco();
  return <Aceite conferir={conferir} aviso={aviso} cancelar={fechar} />;
}

/**
 * O que o app dispara antes de largar a página, em ⌘R, Ir > Painel e Encerrar. Cancelado, ele
 * espera a escolha, que a página diz em `DECIDIDO`: verdadeiro é descartar.
 */
const LARGAR = "casca:largar";
const DECIDIDO = "casca:decidido";

/** A pergunta de descarte das janelas, para o que larga a página inteira. */
function Descarte({ continuar, descartar }: { continuar: () => void; descartar: () => void }) {
  const titulo = "Descartar alterações?";
  const tela = useFocoNoTitulo(titulo);
  useDevolverFoco();
  return (
    <Cobertura rotulo={titulo} className="casca-descarte">
      <section ref={tela}>
        <TelaEstado titulo={titulo} descricao="O que não foi salvo se perde.">
          <Botao variante="contorno" onClick={continuar}>
            Continuar editando
          </Botao>
          <Botao onClick={descartar}>Descartar</Botao>
        </TelaEstado>
      </section>
    </Cobertura>
  );
}

/** O link dos textos, do próprio pacote: seguido, trocaria o documento que está na janela. */
function linkDoAceite(alvo: EventTarget | null) {
  const link = alvo instanceof Element ? alvo.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link) return null;
  const destino = new URL(link.href);
  const doAceite =
    destino.protocol === location.protocol &&
    destino.host === location.host &&
    destino.pathname === "/aceite";
  return doAceite ? link : null;
}

/** O que cobre a tela agora. */
type BloqueioDaConta = "conta_suspensa" | "conta_excluida" | "app_desatualizado";
const TITULOS_DO_BLOQUEIO = {
  conta_suspensa: "A conta está suspensa",
  conta_excluida: "A conta foi excluída",
  app_desatualizado: "Atualize o app",
};

const DESCOBERTA: { sessao: boolean; aceite: boolean; bloqueio: BloqueioDaConta | null } = {
  sessao: false,
  aceite: false,
  bloqueio: null,
};

/** O menu guardado neste Mac para a conta, no formato da consulta que o desenha. */
async function menuGuardado(conta: string) {
  if (conta.startsWith("sem-conta.")) return null;
  const menu = await lerMenuDaCopia(canalDoApp()).catch(() => null);
  const lido = respostaDaPreferenciaDoMenu.safeParse(menu && { ...menu, id: conta, version: 1 });
  return lido.success ? lido.data : null;
}

/** Guarda o menu que está na tela para a próxima abertura, com ou sem internet (ADR 0142). */
function MemoriaDoMenuDoMac({ canal }: { canal: CanalDaPonte }) {
  const { dados, revalidar } = usePreferenciaDoMenu();
  // O que veio da memória conta como recém-lido: a abertura pergunta mesmo assim.
  useEffect(() => void revalidar(), [revalidar]);
  useEffect(() => {
    if (dados) void guardarMenuNaCopia(canal, dados).catch(() => {});
  }, [canal, dados]);
  return null;
}

/**
 * O app ligado à conta: a estrutura, a cobertura sem sessão e o aceite pendente. Só aqui se decide
 * o que a sessão recusada faz: nenhuma tela leva à entrada por conta própria.
 */
function Aplicacao({
  pelaEntrada,
  comFilaDeTarefas,
  ...registro
}: TelasDaCasca & { pelaEntrada: boolean }) {
  const [falha, setFalha] = useState<FalhaDaPonte | null>(null);
  const [motivos, setMotivos] = useState(DESCOBERTA);
  const [avisoDoAceite, setAvisoDoAceite] = useState<string | null>(null);
  const ultimoPedidoAntesDaRecusa = useRef(0);
  const ultimoPedidoConfirmado = useRef(0);
  const ultimoPedidoDaHora = useRef(0);
  const [horaDasTarefasNoServico, setHoraDasTarefasNoServico] = useState<Instante | null>(null);
  const versaoRecusada = useRef(false);
  const ultimaFalhaQueCobre = useRef<FalhaDaPonte | null>(null);
  const conferenciaDoAceite = useRef<{ repetir: boolean } | null>(null);
  const [cliente, setCliente] = useState<
    (Cliente & { dados: PortaDeDadosDoMac; iniciais?: Record<string, unknown> }) | null
  >(null);
  const [tarefasLocais, setTarefasLocais] = useState<ReturnType<typeof ligarTarefasAoMotor>>();
  const [habitosLocais, setHabitosLocais] = useState<ReturnType<typeof ligarHabitosAoMotor>>();
  const [dadosDeEstudos, setDadosDeEstudos] = useState<ReturnType<typeof ligarEstudosAoMotor>>();
  const [agendaLocal, setAgendaLocal] = useState<ReturnType<typeof ligarAgendaAoMotor>>();
  const [dadosDoPainel, setDadosDoPainel] = useState<ReturnType<typeof ligarPainelAoMotor>>();
  const [procuraNaCopia, setProcuraNaCopia] = useState<ProcuraNaCopia>();
  const [salvarImpedido, setSalvarImpedido] = useState<{
    motivo: string;
    semConfirmacao: boolean;
  }>();
  const semRede = useRef(false);
  // Diz, sem guardar o conteúdo, se há texto por salvar em alguma janela ou tela.
  const [janelas] = useState(criarRegistroDeJanelas);
  // Lida no instante da tecla e do Voltar, que podem chegar antes da próxima pintura.
  const coberta = useRef(false);
  // Onde o foco estava quando a tela foi coberta.
  const focoAntes = useRef<WeakRef<HTMLElement> | null>(null);
  // A trava liga no aviso e só solta depois que a cobertura saiu da tela: aqui ela já saiu.
  useLayoutEffect(() => {
    if (motivos.sessao || motivos.aceite || motivos.bloqueio || !coberta.current) return;
    coberta.current = false;
    janelas.notificar();
    const onde = focoAntes.current?.deref();
    focoAntes.current = null;
    if (onde?.isConnected) onde.focus();
    tarefasLocais?.retomar();
  }, [motivos, tarefasLocais, janelas]);
  // Recarregar, ir ao Painel, encerrar e sair largam o texto: com texto por salvar, a casca
  // pergunta antes. A referência guarda quem espera a escolha, e é lida no instante da tecla.
  const aEscolher = useRef<((descartar: boolean) => void) | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  const decidir = useCallback(
    (descartar: boolean) => {
      const escolher = aEscolher.current;
      aEscolher.current = null;
      setPerguntando(false);
      escolher?.(descartar);
      janelas.notificar();
    },
    [janelas],
  );
  const perguntar = useCallback((escolher: (descartar: boolean) => void) => {
    aEscolher.current = escolher;
    setPerguntando(true);
  }, []);
  useEffect(() => {
    const aoLargar = (evento: Event) => {
      if (!janelas.temTexto()) return;
      evento.preventDefault();
      perguntar((descartar) =>
        window.dispatchEvent(new CustomEvent(DECIDIDO, { detail: descartar })),
      );
    };
    // Registrado antes de qualquer janela: Escape encerra a pergunta, e não o que está por baixo.
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape" || !aEscolher.current) return;
      evento.preventDefault();
      evento.stopImmediatePropagation();
      decidir(false);
    };
    window.addEventListener(LARGAR, aoLargar);
    window.addEventListener("keydown", aoTeclar, true);
    return () => {
      window.removeEventListener(LARGAR, aoLargar);
      window.removeEventListener("keydown", aoTeclar, true);
    };
  }, [janelas, perguntar, decidir]);
  const sair = () =>
    janelas.temTexto() ? perguntar((descartar) => descartar && sairDaPagina()) : sairDaPagina();
  // "Sair da conta…" vem do menu do app: a página assume o pedido e mostra a saída.
  const [saindo, setSaindo] = useState(false);
  const saidaEmCurso = useRef(false);
  const [semContato, setSemContato] = useState(false);
  const [canal] = useState(canalDoApp);
  useEffect(() => {
    const aoSair = (evento: Event) => {
      evento.preventDefault();
      if (!janelas.temTexto()) return setSaindo(true);
      perguntar((descartar) => descartar && setSaindo(true));
    };
    window.addEventListener("casca:sair", aoSair);
    return () => window.removeEventListener("casca:sair", aoSair);
  }, [janelas, perguntar]);
  // Em qualquer tela: o módulo só põe o link, e quem sabe o que fazer com ele no app é a casca.
  const [lendo, setLendo] = useState(false);
  const [confirmacoes, setConfirmacoes] = useState(0);
  useEffect(() => {
    const aoClicar = (evento: MouseEvent) => {
      const link = linkDoAceite(evento.target);
      if (!link) return;
      evento.preventDefault();
      // No WebKit o clique não dá foco ao link: sem isto, fechada a tela, o foco não volta a ele.
      link.focus();
      setLendo(true);
    };
    document.addEventListener("click", aoClicar, true);
    return () => document.removeEventListener("click", aoClicar, true);
  }, []);
  // O aceite só é anunciado às telas com a tela dele já fechada: o foco que elas escolhem fica.
  const [anunciados, setAnunciados] = useState(0);
  useEffect(() => {
    if (!lendo && !motivos.aceite && !motivos.sessao && !motivos.bloqueio)
      setAnunciados(confirmacoes);
  }, [confirmacoes, lendo, motivos]);
  // Como na primeira pintura do navegador, as telas só são montadas já sabendo a conta.
  useEffect(() => {
    let montado = true;
    const cobrir = (novos: Partial<typeof DESCOBERTA>) => {
      if (!coberta.current) {
        const atual = document.activeElement;
        focoAntes.current = atual instanceof HTMLElement ? new WeakRef(atual) : null;
      }
      coberta.current = true;
      setMotivos((antes) => ({ ...antes, ...novos }));
    };
    void abrirDadosDoMac({
      canal: canalComCopia(
        // Cofre e menu seguem separados (ADRs 0134 e 0142). Sem os blocos no primeiro
        // lote, Seu dia caberia nele e uma demora prenderia o perfil e Tarefas de hoje.
        // A pergunta sobre o envio de antes de recarregar também: presa, ela prenderia o Painel.
        canalEmLote(canalDoApp(), [
          "situacaoDoCofre",
          "preferenciaDoMenu",
          "tarefasDoSeuDia",
          "detalheDaTarefa",
        ]),
        () => new Date(relogio.agora()),
        () => !coberta.current && !versaoRecusada.current,
      ),
      aoSaberAHora: relogio.acertar,
      aoResponder: (nova, { pedido, ultimoPedidoIniciado, leituraDoServico }) => {
        if (!montado) return;
        // A recusa invalida também os pedidos que já estavam em voo quando ela chegou.
        const posteriorARecusa = pedido > ultimoPedidoAntesDaRecusa.current;
        if (!nova) {
          if (posteriorARecusa) {
            ultimoPedidoConfirmado.current = Math.max(ultimoPedidoConfirmado.current, pedido);
            if (
              leituraDoServico?.consulta === "tarefasDeHoje" &&
              pedido > ultimoPedidoDaHora.current
            ) {
              ultimoPedidoDaHora.current = pedido;
              setHoraDasTarefasNoServico(leituraDoServico.hora);
            }
            versaoRecusada.current = false;
            // A barra mostra a hora da cópia só sem rede: a mudança dela pede um resumo novo.
            if (semRede.current) window.dispatchEvent(new Event("casca:barra"));
            semRede.current = false;
            setMotivos((antes) =>
              antes.sessao || antes.bloqueio ? { ...antes, sessao: false, bloqueio: null } : antes,
            );
            setFalha(null);
          }
          return;
        }
        const { codigo } = nova;
        if (
          codigo === "sem_sessao" ||
          codigo === "sem_contato" ||
          codigo === "aceite_pendente" ||
          codigo === "conta_suspensa" ||
          codigo === "conta_excluida" ||
          codigo === "app_desatualizado"
        ) {
          if (pedido <= ultimoPedidoConfirmado.current) return;
          ultimoPedidoAntesDaRecusa.current = ultimoPedidoIniciado;
          ultimaFalhaQueCobre.current = nova;
        }
        if (codigo === "sem_sessao" || codigo === "sem_contato") {
          // Sem contato há 30 dias, a saída é a internet; o acesso guardado continua valendo.
          setSemContato(codigo === "sem_contato");
          cobrir({ sessao: true });
          // Entrando pelo navegador, sem nada a perder e com o acesso encerrado, a saída é a
          // entrada. Com o acesso guardado, a entrada devolveria ao painel.
          if (codigo === "sem_sessao" && pelaEntrada && !janelas.temTexto())
            void acesso.situacao().then(
              (lido) => {
                if (!noPainel(lido) && !janelas.temTexto())
                  navegarSemAvisoDeRascunho(() => location.assign("/"));
              },
              () => {},
            );
        } else if (codigo === "aceite_pendente") {
          cobrir(posteriorARecusa ? { sessao: false, aceite: true } : { aceite: true });
        } else if (
          codigo === "app_desatualizado" ||
          codigo === "conta_suspensa" ||
          codigo === "conta_excluida"
        ) {
          versaoRecusada.current = codigo === "app_desatualizado";
          cobrir({ bloqueio: codigo });
        } else if (situacao(nova) && !versaoRecusada.current) {
          const antes = semRede.current;
          semRede.current = codigo === "sem_internet";
          if (antes !== semRede.current) window.dispatchEvent(new Event("casca:barra"));
          if (semRede.current && pedido > ultimoPedidoDaHora.current) {
            ultimoPedidoDaHora.current = pedido;
            setHoraDasTarefasNoServico(null);
          }
          setFalha(nova);
        }
      },
    }).then(async (dados) => {
      // Antes do primeiro desenho: o menu já sai no formato escolhido.
      const menu = await menuGuardado(dados.conta);
      if (!montado) return;
      // Coberta, a casca segura a janela aberta e a tela: Voltar não leva o texto.
      // Perguntando, a casca também segura a janela: Voltar não leva o texto.
      const estaCoberta = () => coberta.current || aEscolher.current !== null;
      setCliente({
        dados,
        navegacao: navegacao(estaCoberta),
        relogio,
        ids,
        segurarJanelas: estaCoberta,
        registroDeJanelas: janelas,
        ...(menu && { iniciais: { preferenciaDoMenu: menu } }),
      });
    });
    return () => {
      montado = false;
    };
  }, [pelaEntrada, janelas]);
  const aviso = situacao(falha);
  const conta = cliente?.dados.conta;
  const titular = comFilaDeTarefas && conta && !conta.startsWith("sem-conta.") ? conta : null;
  // Monte as telas no mesmo ciclo da ligação para a barra e o Painel dividirem o primeiro lote.
  // Só instalamos as portas aqui. A leitura da fila continua assíncrona.
  useLayoutEffect(() => {
    if (!cliente || !titular) return;
    const ligacao = ligarTarefasAoMotor(
      canalDoApp(),
      cliente.dados,
      { ids, relogio },
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
      () => (coberta.current || versaoRecusada.current ? ultimaFalhaQueCobre.current : null),
    );
    const comCaptura = ligarCapturaAoMotor(
      ligacao.dados,
      ligacao.motor,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
    );
    const comNotas = ligarNotasAoMotor(
      comCaptura,
      ligacao.motor,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
    );
    const dadosBase = ligarProjetosAoMotor(
      comNotas,
      ligacao.motor,
      relogio,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
      ligacao.foraDaCopia,
    );
    // A edição de nota que a fila levou e voltou recusada vira a outra versão ao fim do envio.
    ligacao.observar(() => void dadosBase.retomar().catch(() => {}));
    const capturaDaJanela = capturaNativa({
      conta: titular,
      motor: ligacao.motor,
      permitido: () => !coberta.current && !versaoRecusada.current && !saidaEmCurso.current,
    });
    const janelaComCaptura = window as typeof window & {
      capturaNativa?: ReturnType<typeof capturaNativa>["guardar"];
    };
    janelaComCaptura.capturaNativa = capturaDaJanela.guardar;
    const barra = resumoDaBarra({
      conta: titular,
      motor: ligacao.motor,
      relogio,
      canal: canalDoApp(),
      permitido: () => !coberta.current && !versaoRecusada.current && !saidaEmCurso.current,
      semRede: () => semRede.current,
      consultarAgenda: () =>
        cliente.dados.consultar("agendaDoPainel", undefined, { somenteServico: true }),
    });
    const atualizarBarra = () => void barra.atualizar();
    const dados = {
      ...dadosBase,
      async enviar(operacao: Parameters<typeof dadosBase.enviar>[0]) {
        const recibo = await dadosBase.enviar(operacao);
        atualizarBarra();
        return recibo;
      },
    };
    const pararBarra = ligacao.observar(atualizarBarra);
    window.addEventListener("casca:barra", atualizarBarra);
    window.addEventListener("focus", atualizarBarra);
    void barra.atualizar();
    const habitos = ligarHabitosAoMotor(
      { ...ligacao, dados },
      relogio,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
    );
    const agenda = ligarAgendaAoMotor(
      habitos.dados,
      ligacao.motor,
      relogio,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
      ligacao.observar,
    );
    const contaLocal = ligarContaAoMotor(
      agenda.dados,
      ligacao.motor,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
      ligacao.observar,
    );
    const painel = ligarPainelAoMotor(
      contaLocal,
      ligacao.motor,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
      ligacao.observar,
    );
    const estudos = ligarEstudosAoMotor(
      painel,
      ligacao.motor,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
      ligacao.observar,
    );
    const comPlanos = ligarPlanosAoMotor(
      estudos,
      ligacao.motor,
      () => !coberta.current && !versaoRecusada.current,
      () => semRede.current,
    );
    setDadosDoPainel(painel);
    setDadosDeEstudos(
      atenderComACopiaTrancada(
        comPlanos,
        cliente.dados,
        () => ligacao.motor.visao(),
        (motivo, semConfirmacao) => setSalvarImpedido({ motivo, semConfirmacao }),
      ),
    );
    setTarefasLocais({
      ...ligacao,
      dados,
      // Ao voltar a conexão, o que ficou guardado das capturas e das notas é tentado de novo.
      retomar: () => {
        void comCaptura.retomar().catch(() => {});
        void dados.retomar().catch(() => {});
        void painel.retomar().catch(() => {});
        void estudos.retomar().catch(() => {});
        return ligacao.retomar();
      },
    });
    setHabitosLocais(habitos);
    setAgendaLocal(agenda);
    setProcuraNaCopia(() =>
      criarProcuraNaCopia(
        ligacao.motor,
        () => !coberta.current && !versaoRecusada.current,
        () => lerAreasDaCopia(canal),
      ),
    );
    return () => {
      setDadosDeEstudos(undefined);
      estudos.encerrarEstudos();
      setDadosDoPainel(undefined);
      painel.encerrarPainel();
      capturaDaJanela.encerrar();
      if (janelaComCaptura.capturaNativa === capturaDaJanela.guardar)
        delete janelaComCaptura.capturaNativa;
      pararBarra();
      window.removeEventListener("casca:barra", atualizarBarra);
      window.removeEventListener("focus", atualizarBarra);
      barra.encerrar();
      habitos.encerrar();
      agenda.encerrar();
      ligacao.encerrar();
    };
  }, [canal, cliente, titular]);
  // A cópia só limita a tela quando o serviço ficou fora de alcance.
  const somenteLeitura = falha?.codigo === "sem_internet";
  const estadoDaCopia = useSituacaoDaCopia(
    !motivos.sessao && !motivos.aceite && !motivos.bloqueio ? cliente?.dados : undefined,
    somenteLeitura,
  );
  let referencia: ReferenciaDaLeitura | null = null;
  if (somenteLeitura && estadoDaCopia.situacao === "dados_de") {
    referencia = { origem: "copia", hora: estadoDaCopia.hora };
  } else if (!somenteLeitura && horaDasTarefasNoServico) {
    referencia = { origem: "servico", hora: horaDasTarefasNoServico };
  }
  // Só a pessoa destranca a chave: o aviso vale com internet ou sem.
  const trancada =
    estadoDaCopia.situacao === "chave_bloqueada" || estadoDaCopia.situacao === "precisa_decisao";
  const filaDisponivel = !trancada && (!somenteLeitura || estadoDaCopia.situacao === "dados_de");
  const estavaTrancada = useRef(false);
  useEffect(() => {
    if (trancada) {
      estavaTrancada.current = true;
    } else if (estavaTrancada.current) {
      // Aberta por qualquer caminho: as telas releem e o que estava guardado sai.
      estavaTrancada.current = false;
      setSalvarImpedido(undefined);
      window.dispatchEvent(new Event("focus"));
      void tarefasLocais?.retomar();
    }
  }, [trancada, tarefasLocais]);
  const escrita = filaDisponivel ? tarefasLocais?.escrita : undefined;
  // Depois de entrar de novo, uma leitura que passa descobre a tela, e as que falharam releem.
  const conferirSessao = useCallback(async () => {
    await cliente?.dados.consultar("minhaConta");
    window.dispatchEvent(new Event("focus"));
  }, [cliente]);
  // Só uma leitura que passa descobre a tela: dizer que aceitou não basta.
  const conferirAceite = useCallback(async () => {
    // A tela aberta pelo link confere mesmo sem a cobertura da recusa.
    const pedida = motivos.aceite || lendo;
    if (!cliente || !pedida || motivos.sessao || motivos.bloqueio) return;
    // Foco, reconexão e "Já aceitei" durante a mesma leitura pedem uma só nova conferência.
    if (conferenciaDoAceite.current) {
      conferenciaDoAceite.current.repetir = true;
      return;
    }
    const conferencia = { repetir: false };
    conferenciaDoAceite.current = conferencia;
    let repetiuPorRecusa = false;
    try {
      do {
        conferencia.repetir = false;
        const recusa = ultimoPedidoAntesDaRecusa.current;
        setAvisoDoAceite(null);
        let confirmou = false;
        try {
          await cliente.dados.consultar("tarefasDeHoje");
          confirmou = true;
        } catch (erro) {
          if (erro instanceof FalhaDeDados && erro.codigo === "sem_resposta") {
            setAvisoDoAceite(avisoSemServico("É preciso internet para conferir o aceite."));
          }
        }
        const novaRecusa = ultimoPedidoAntesDaRecusa.current !== recusa;
        // A sessão e o bloqueio da conta têm precedência sobre o aceite.
        if (novaRecusa && ultimaFalhaQueCobre.current?.codigo !== "aceite_pendente") return;
        if (conferencia.repetir) {
          repetiuPorRecusa = false;
          continue;
        }
        if (!confirmou) return;
        // Ao voltar, o menu também consulta o serviço. Uma recusa atrasada invalida a
        // resposta positiva em trânsito. Exigimos uma leitura posterior, só uma vez.
        if (novaRecusa) {
          if (repetiuPorRecusa) return;
          repetiuPorRecusa = true;
          conferencia.repetir = true;
          continue;
        }
        setMotivos((antes) => ({ ...antes, aceite: false }));
        setConfirmacoes((antes) => antes + 1);
        // O foco que avisa as telas após o sucesso não pede outra conferência.
        window.dispatchEvent(new Event("focus"));
        return;
      } while (conferencia.repetir);
    } finally {
      conferenciaDoAceite.current = null;
    }
  }, [cliente, lendo, motivos.aceite, motivos.sessao, motivos.bloqueio]);
  useEffect(() => {
    if (!comFilaDeTarefas || !motivos.aceite || motivos.sessao) return;
    const aoVoltar = () => void conferirAceite();
    window.addEventListener("focus", aoVoltar);
    window.addEventListener("online", aoVoltar);
    return () => {
      window.removeEventListener("focus", aoVoltar);
      window.removeEventListener("online", aoVoltar);
    };
  }, [comFilaDeTarefas, conferirAceite, motivos.aceite, motivos.sessao]);

  return (
    <>
      <div
        className="casca-conteudo"
        data-coberta={motivos.sessao || motivos.aceite || Boolean(motivos.bloqueio) || undefined}
      >
        {!motivos.bloqueio && <AvisoDeAtualizacao canal={canal} />}
        <div className="casca-situacao" role="status">
          {trancada || (somenteLeitura && estadoDaCopia.situacao !== "ao_vivo") ? (
            <>
              <AvisoDaCopia estado={estadoDaCopia} comFila={Boolean(escrita)} />
              {/* O aviso da cópia fala das tarefas: o resto continua esperando o serviço. */}
              {somenteLeitura ? (
                <p>
                  {avisoSemServico(
                    VOLTA_COM_A_CONEXAO,
                    undefined,
                    "O resto volta junto com o serviço.",
                  )}
                </p>
              ) : (
                aviso && <TelaEstado {...aviso} icone="aviso" />
              )}
            </>
          ) : (
            aviso && <TelaEstado {...aviso} icone="aviso" />
          )}
          {somenteLeitura && <MotivoDaRestricao comFila={Boolean(escrita)} />}
        </div>
        {trancada && salvarImpedido && (
          <SalvarImpedido
            {...salvarImpedido}
            estado={estadoDaCopia}
            fechar={() => setSalvarImpedido(undefined)}
          />
        )}
        {/* Uma leitura já em curso é reaproveitada ao revalidar. A primeira precisa incluir a fila. */}
        {cliente && (!titular || tarefasLocais?.dados.conta === titular) && (
          <ProvedorDoCliente
            {...cliente}
            dados={
              dadosDeEstudos ??
              dadosDoPainel ??
              agendaLocal?.dados ??
              habitosLocais?.dados ??
              tarefasLocais?.dados ??
              cliente.dados
            }
            aceitesConfirmados={anunciados}
            semInternet={somenteLeitura}
          >
            <GerenteDaTransparenciaDoMac />
            <MemoriaDoMenuDoMac canal={canal} />
            <CapaDoMac
              key={cliente.dados.conta}
              canal={canal}
              conta={cliente.dados.conta}
              semInternet={somenteLeitura}
            >
              <EnviosDoMac>
                <ProvedorDaReferenciaDoPainel value={referencia}>
                  <ContextoDoEnvio value={tarefasLocais?.envio}>
                    <Telas
                      {...registro}
                      somenteLeitura={somenteLeitura}
                      esconderAssistente={Boolean(
                        motivos.sessao || motivos.aceite || motivos.bloqueio,
                      )}
                      escrita={escrita}
                      escritaDosHabitos={filaDisponivel ? habitosLocais?.escrita : undefined}
                      escritaDaAgenda={agendaLocal?.escrita}
                      procuraNaCopia={procuraNaCopia}
                    />
                  </ContextoDoEnvio>
                </ProvedorDaReferenciaDoPainel>
              </EnviosDoMac>
            </CapaDoMac>
            {lendo && (
              <LeituraDoAceite
                conferir={conferirAceite}
                aviso={avisoDoAceite}
                confirmacoes={confirmacoes}
                aoFechar={() => setLendo(false)}
              />
            )}
          </ProvedorDoCliente>
        )}
      </div>
      {motivos.sessao ? (
        <AvisoDaSessao semContato={semContato} conferir={conferirSessao} sair={sair} />
      ) : motivos.bloqueio ? (
        <Cobertura rotulo={TITULOS_DO_BLOQUEIO[motivos.bloqueio]} className="casca-sem-sessao">
          <TelaEstado
            titulo={TITULOS_DO_BLOQUEIO[motivos.bloqueio]}
            descricao={ultimaFalhaQueCobre.current?.mensagem ?? ""}
            icone="aviso"
          >
            {motivos.bloqueio === "conta_suspensa" && (
              <Botao onClick={() => void conferirSessao().catch(() => {})}>Tentar de novo</Botao>
            )}
            {motivos.bloqueio === "app_desatualizado" && (
              <>
                <p>
                  O que ainda não foi enviado continua guardado neste Mac e sai depois da
                  atualização.
                </p>
                <AvisoDeAtualizacao canal={canal} exigida />
              </>
            )}
          </TelaEstado>
        </Cobertura>
      ) : (
        motivos.aceite && <Aceite conferir={conferirAceite} aviso={avisoDoAceite} />
      )}
      {saindo && (
        <Cobertura
          rotulo="Sair da conta"
          className="casca-saida"
          aoEscapar={() => {
            if (!saidaEmCurso.current) setSaindo(false);
          }}
        >
          <TelaDeSaida
            canal={canal}
            enviarAgora={
              somenteLeitura || motivos.sessao || motivos.aceite || motivos.bloqueio
                ? undefined
                : tarefasLocais?.enviarAgora
            }
            continuar={() => setSaindo(false)}
            aoSair={(emCurso) => {
              saidaEmCurso.current = emCurso;
            }}
          />
        </Cobertura>
      )}
      {perguntando && <Descarte continuar={() => decidir(false)} descartar={() => decidir(true)} />}
    </>
  );
}
