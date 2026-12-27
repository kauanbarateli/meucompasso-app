"use client";

/** O que a casca entrega às telas, e os ganchos com que elas leem e escrevem. */
import { type DiaCivil, diaCivilDe, type Fuso, intervaloDoDia } from "@app/base/tempo";
import {
  type QueryCache,
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  createContext,
  Fragment,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { FalhaDeDados, type FontesDaOperacao, type PortaDeDados } from "./dados.ts";
import {
  abrirJanela,
  aoCair,
  entradaQueSobra,
  fecharJanela,
  type JanelaDaVez,
  MARCA_DA_JANELA,
  nenhumaJanela,
} from "./lib/janela.ts";
import { criarMemoriaDaConta } from "./lib/memoria-da-conta.ts";
import { avisosDaConta, dispensarAvisoDeLote, observarLotes, versaoDeLotes } from "./lote.ts";

/** Uma ação encaixada pode proteger o fechamento da janela que a contém. */
export interface ProtecaoDeFechamento {
  temRascunho: () => boolean;
  pedir: (fechar: () => void) => void;
}
export const ContextoDeProtecaoDeFechamento =
  createContext<RefObject<ProtecaoDeFechamento | null> | null>(null);

export interface PortaDeNavegacao {
  endereco: string;
  irPara(destino: string): void;
  /** Altera o endereço da tela atual sem criar outra entrada de histórico. */
  substituirEndereco?(destino: string): void;
  observar?(aoMudar: (endereco: string) => void): () => void;
  /** A casca informa recarga ou retorno de página preservada. */
  observarRetomada?(reler: () => void): () => void;
}

/** A casca sincroniza o roteador; as demais preservam o estado do histórico do navegador. */
export function substituirEndereco(navegacao: PortaDeNavegacao, destino: string | URL) {
  if (navegacao.substituirEndereco) navegacao.substituirEndereco(destino.toString());
  else history.replaceState(history.state, "", destino);
}

export interface Cliente extends FontesDaOperacao {
  /** A casca informa quando não alcança o serviço. */
  semInternet?: boolean;
  /** A casca pode pausar o fechamento das janelas enquanto a tela está suspensa. */
  segurarJanelas?: boolean | (() => boolean);
  /** A casca compartilha o mesmo registro com a porta que trata o aceite. */
  registroDeJanelas?: RegistroDeJanelas;
  /** A casca incrementa quando o aceite é confirmado sem desmontar a tela. */
  aceitesConfirmados?: number;
  dados: PortaDeDados;
  navegacao: PortaDeNavegacao;
  /** Abre a entrada ao perder a sessão em uma consulta, quando a tela pode sair. */
  abrirEntradaAoPerderSessao?: boolean;
}

interface SinalDaJanela {
  segurada(): boolean;
  temTexto(): boolean;
}

export interface RegistroDeJanelas {
  registrar(sinal: SinalDaJanela): () => void;
  algumaSegurada(): boolean;
  temTexto(): boolean;
  observar(ouvinte: () => void): () => void;
  notificar(): void;
}

/** Um único registro informa bloqueios e presença de texto, sem guardar o conteúdo. */
export function criarRegistroDeJanelas(): RegistroDeJanelas {
  const sinais = new Set<SinalDaJanela>();
  const ouvintes = new Set<() => void>();
  let agendado = false;
  const registro: RegistroDeJanelas = {
    registrar(sinal) {
      sinais.add(sinal);
      registro.notificar();
      return () => {
        sinais.delete(sinal);
        registro.notificar();
      };
    },
    algumaSegurada: () => [...sinais].some((sinal) => sinal.segurada()),
    temTexto: () => [...sinais].some((sinal) => sinal.temTexto()),
    observar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    notificar() {
      if (agendado) return;
      agendado = true;
      queueMicrotask(() => {
        agendado = false;
        for (const ouvinte of ouvintes) ouvinte();
      });
    },
  };
  return registro;
}

const ContextoDaMemoria = createContext<ReturnType<typeof criarMemoriaDaConta> | null>(null);

/**
 * Um valor da conta que as telas dividem e que continua depois de elas saírem. Devolve o valor e
 * o aviso de que ele mudou. Enquanto `pendente` for verdadeiro, sair ou recarregar avisa.
 */
export function useMemoriaDaConta<T>(
  chave: string,
  criar: () => T,
  pendente: (valor: T) => boolean,
): [T, () => void] {
  const memoria = useContext(ContextoDaMemoria);
  const { dados: porta } = useCliente();
  if (!memoria) throw new Error("Falta o ProvedorDoCliente em volta da tela.");
  useSyncExternalStore(memoria.observar, memoria.versao, memoria.versao);
  return [memoria.abrir(porta.conta, chave, criar, pendente), memoria.mudou];
}

/** O aviso ao sair vale em qualquer tela, e não só na que criou a pendência. */
function GuardaDaMemoria() {
  const memoria = useContext(ContextoDaMemoria);
  if (!memoria) return null;
  return <Proteger memoria={memoria} />;
}

function Proteger({ memoria }: { memoria: ReturnType<typeof criarMemoriaDaConta> }) {
  const { observar, haPendencia } = memoria;
  useProtegerRascunho(useSyncExternalStore(observar, haPendencia, haPendencia));
  return null;
}

const Contexto = createContext<Cliente | null>(null);
const ContextoDeJanelas = createContext<RegistroDeJanelas | null>(null);

type OuvinteDaVolta = (evento: PopStateEvent) => void;

function observarVolta(ouvir: OuvinteDaVolta) {
  const pagina = window as Window & { __appVoltas?: Set<OuvinteDaVolta> };
  // No site, o HTML já instalou o ouvinte antes do roteador. O pacote do Mac o instala aqui.
  if (!pagina.__appVoltas) {
    const voltas = new Set<OuvinteDaVolta>();
    pagina.__appVoltas = voltas;
    window.addEventListener(
      "popstate",
      (evento) => {
        for (const ouvinte of voltas) {
          ouvinte(evento);
          if (evento.cancelBubble) break;
        }
      },
      true,
    );
  }
  const voltas = pagina.__appVoltas;
  voltas.add(ouvir);
  return () => voltas.delete(ouvir);
}

interface EntradaDoDialogo {
  marca: string;
  estado: Record<string, unknown>;
  endereco: string;
  segurada: () => boolean;
  avisar: () => void;
}

const entradasDosDialogos = new Map<HTMLDialogElement, EntradaDoDialogo>();

interface EntradaEmRemontagem {
  registro: RegistroDeJanelas;
  endereco: string;
  estadoAnterior: unknown;
}

const entradasEmRemontagem = new Map<string, EntradaEmRemontagem>();

/** O roteador pode regravar a entrada atual sem conhecer a marca da janela. */
const marcasAtivas = new Map<string, string>();
let substituicaoProtegida: History["replaceState"] | null = null;

function preservarMarcaNaEntrada(marca: string, endereco: string) {
  marcasAtivas.set(marca, endereco);
  if (history.replaceState !== substituicaoProtegida) {
    const anterior = history.replaceState;
    const protegida: History["replaceState"] = (
      estado: unknown,
      titulo: string,
      destino?: string | URL | null,
    ) => {
      const marcaAtual: unknown = history.state?.[MARCA_DA_JANELA];
      const enderecoDoDestino =
        destino == null ? location.href : new URL(destino, location.href).href;
      const mesmaEntrada =
        typeof marcaAtual === "string" &&
        marcasAtivas.get(marcaAtual) === location.href &&
        enderecoDoDestino === location.href;
      if (
        mesmaEntrada &&
        estado !== null &&
        typeof estado === "object" &&
        !Array.isArray(estado) &&
        !Object.hasOwn(estado, MARCA_DA_JANELA)
      ) {
        anterior.call(history, { ...estado, [MARCA_DA_JANELA]: marcaAtual }, titulo, destino);
      } else anterior.call(history, estado, titulo, destino);
    };
    substituicaoProtegida = protegida;
    history.replaceState = protegida;
  }
  return () => {
    marcasAtivas.delete(marca);
  };
}

interface OpcoesDoHistoricoDaJanela {
  segurar?: () => boolean;
  aoImpedirVolta?: () => void;
  aoFechar: () => void;
}

/**
 * A janela aberta numa tela que abre uma de cada vez. A que fechou ainda avisa depois de sumir
 * (o evento do navegador, a resposta de um envio), e nesse intervalo outra já pode ter sido
 * pedida. Por isso se desenha por `montar`: cada pedido nasce uma janela nova, e o `fechar` que
 * ela recebe só fecha a ela. O `fechar` de fora do `montar` fecha a janela daquele desenho.
 */
export function useJanelaAberta<Aberta>() {
  const [estado, definir] = useState<JanelaDaVez<Aberta>>(nenhumaJanela);
  const { aberta, vez } = estado;
  const abrir = useCallback((nova: Aberta) => definir((antes) => abrirJanela(antes, nova)), []);
  const fechar = useCallback(() => definir((antes) => fecharJanela(antes, vez)), [vez]);
  const montar = (desenhar: (aberta: Aberta, fechar: () => void) => ReactNode) =>
    aberta === null ? null : <Fragment key={vez}>{desenhar(aberta, fechar)}</Fragment>;
  return { aberta, abrir, fechar, montar };
}

/** Uma janela ocupa uma entrada; a casca pode impedir a volta enquanto está pausada. */
export function useHistoricoDaJanela(opcoes: OpcoesDoHistoricoDaJanela) {
  return useFechamentoDaJanela(opcoes).fechar;
}

/** Ligue finalizar ao onClose para o diálogo devolver o foco antes de limpar o estado. */
export function useHistoricoDoDialogo({
  dialogoRef,
  ...opcoes
}: OpcoesDoHistoricoDaJanela & { dialogoRef: RefObject<HTMLDialogElement | null> }) {
  return useFechamentoDaJanela({
    ...opcoes,
    dialogoRef,
    solicitarFechamento: () => {
      const dialogo = dialogoRef.current;
      if (!dialogo?.open) return false;
      dialogo.close();
      return true;
    },
  });
}

function useFechamentoDaJanela({
  segurar,
  aoImpedirVolta,
  aoFechar,
  dialogoRef,
  solicitarFechamento,
}: OpcoesDoHistoricoDaJanela & {
  dialogoRef?: RefObject<HTMLDialogElement | null>;
  /** Retorna true quando o diálogo ainda vai emitir close. */
  solicitarFechamento?: () => boolean;
}) {
  const { segurarJanelas } = useCliente();
  const janelas = useContext(ContextoDeJanelas);
  if (!janelas) throw new Error("Falta o ProvedorDoCliente em volta da janela.");
  const atual = useRef({ segurar, segurarJanelas, aoImpedirVolta, aoFechar, solicitarFechamento });
  atual.current = { segurar, segurarJanelas, aoImpedirVolta, aoFechar, solicitarFechamento };
  const fechar = useRef<() => void>(() => {});
  const finalizar = useRef<() => void>(() => {});
  const montagem = useRef(0);

  useLayoutEffect(() => {
    const estaMontagem = ++montagem.current;
    const endereco = location.href;
    const marcaAtual: unknown = history.state?.[MARCA_DA_JANELA];
    const retirada = typeof marcaAtual === "string" ? entradasEmRemontagem.get(marcaAtual) : null;
    const remontagem = retirada?.registro === janelas && retirada.endereco === endereco;
    const marca = remontagem && typeof marcaAtual === "string" ? marcaAtual : crypto.randomUUID();
    const estadoAnterior = remontagem ? retirada.estadoAnterior : history.state;
    const estado = { ...history.state, [MARCA_DA_JANELA]: marca };
    if (remontagem) entradasEmRemontagem.delete(marca);
    else history.pushState(estado, "", endereco);
    const deixarDePreservar = preservarMarcaNaEntrada(marca, endereco);
    let voltaSolicitada = false;
    let fechamentoSolicitado = false;
    let finalizada = false;
    const seguradaPelaCasca = () => {
      const sinal = atual.current.segurarJanelas;
      return typeof sinal === "function" ? sinal() : Boolean(sinal);
    };
    const segurada = () => seguradaPelaCasca() || Boolean(atual.current.segurar?.());
    const avisarDaVoltaImpedida = () => {
      const avisar = atual.current.aoImpedirVolta;
      if (avisar && !seguradaPelaCasca()) avisar();
    };
    const retirarSinal = janelas.registrar({ segurada, temTexto: () => false });
    const dialogo = dialogoRef?.current;
    if (dialogo)
      entradasDosDialogos.set(dialogo, {
        marca,
        estado,
        endereco,
        segurada,
        avisar: avisarDaVoltaImpedida,
      });
    const concluir = () => {
      if (finalizada) return;
      finalizada = true;
      atual.current.aoFechar();
    };
    finalizar.current = concluir;
    const solicitar = () => {
      if (fechamentoSolicitado || finalizada) return;
      fechamentoSolicitado = true;
      if (!atual.current.solicitarFechamento?.()) concluir();
    };
    const restaurar = () => {
      // Um salto pode ter atravessado a própria tela: restaura-a antes da janela.
      if (location.href !== endereco) history.pushState(estadoAnterior, "", endereco);
      history.pushState(estado, "", endereco);
    };
    const aoVoltar = (evento: PopStateEvent) => {
      const destino = history.state?.[MARCA_DA_JANELA];
      const passo = aoCair(destino, marca, voltaSolicitada);
      if (passo === "volta-de-novo") history.back();
      if (passo !== "segue") return;
      const internas = [...entradasDosDialogos]
        .filter(
          ([elemento]) => elemento !== dialogo && elemento.open && dialogo?.contains(elemento),
        )
        .map(([, entrada]) => entrada);
      if (internas.some((entrada) => entrada.marca === destino)) return;
      if (!voltaSolicitada && internas.some((entrada) => entrada.segurada())) {
        evento.stopImmediatePropagation();
        restaurar();
        for (const entrada of internas) history.pushState(entrada.estado, "", entrada.endereco);
        internas.findLast((entrada) => entrada.segurada())?.avisar();
        return;
      }
      if (!voltaSolicitada && segurada()) {
        evento.stopImmediatePropagation();
        restaurar();
        avisarDaVoltaImpedida();
        return;
      }
      solicitar();
    };
    fechar.current = () => {
      if (fechamentoSolicitado || finalizada || voltaSolicitada || segurada()) return;
      if (history.state?.[MARCA_DA_JANELA] !== marca) solicitar();
      else {
        voltaSolicitada = true;
        history.back();
      }
    };
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      const janelaDoFoco =
        evento.target instanceof Element ? evento.target.closest("dialog[open]") : null;
      // A janela de dentro recebe Esc mesmo se o envio devolveu o foco ao corpo da página.
      if (
        dialogo?.querySelector("dialog[open]") ||
        (dialogo && janelaDoFoco && janelaDoFoco !== dialogo)
      )
        return;
      if (segurada()) {
        evento.preventDefault();
        evento.stopImmediatePropagation();
        avisarDaVoltaImpedida();
      }
    };
    const pararDeObservarVolta = observarVolta(aoVoltar);
    window.addEventListener("keydown", aoTeclar, true);
    return () => {
      pararDeObservarVolta();
      deixarDePreservar();
      window.removeEventListener("keydown", aoTeclar, true);
      retirarSinal();
      if (dialogo) entradasDosDialogos.delete(dialogo);
      fechar.current = () => {};
      // A entrada continua ativa mesmo se uma regravação escapou do protetor do roteador.
      if (
        history.state?.[MARCA_DA_JANELA] == null &&
        location.href === endereco &&
        !voltaSolicitada &&
        !fechamentoSolicitado &&
        !finalizada
      ) {
        history.replaceState({ ...history.state, [MARCA_DA_JANELA]: marca }, "", endereco);
      }
      const retirada =
        history.state?.[MARCA_DA_JANELA] === marca
          ? { registro: janelas, endereco, estadoAnterior }
          : null;
      if (retirada) entradasEmRemontagem.set(marca, retirada);
      // A montagem que substitui esta na mesma atualização herda a entrada ativa.
      queueMicrotask(() => {
        if (retirada) {
          if (entradasEmRemontagem.get(marca) !== retirada) return;
          entradasEmRemontagem.delete(marca);
        }
        if (montagem.current !== estaMontagem) return;
        if (history.state?.[MARCA_DA_JANELA] === marca) {
          history.replaceState(entradaQueSobra(history.state, estadoAnterior), "", location.href);
        }
        concluir();
      });
    };
  }, [dialogoRef, janelas]);
  return { fechar: () => fechar.current(), finalizar: () => finalizar.current() };
}

/** Protege uma janela sem guardar seu conteúdo. `mudou` deve ler o valor atual no momento da saída. */
export function useJanelaComRascunho({
  dialogoRef,
  mudou,
  ocupado,
  aoFechar,
}: {
  dialogoRef: RefObject<HTMLDialogElement | null>;
  mudou: () => boolean;
  ocupado: () => boolean;
  aoFechar: () => void;
}) {
  const cliente = useCliente();
  const registro = useContext(ContextoDeJanelas);
  const atual = useRef({ mudou, ocupado });
  atual.current = { mudou, ocupado };
  const [perguntando, setPerguntando] = useState(false);
  const perguntaAberta = useRef(false);
  const continuarRef = useRef<HTMLButtonElement>(null);
  const focoAnterior = useRef<HTMLElement | null>(null);
  const ultimoCampo = useRef<HTMLElement | null>(null);
  const restaurarFoco = useRef(false);
  useLayoutEffect(() => {
    const dialogo = dialogoRef.current;
    if (!dialogo) return;
    const lembrar = (evento: FocusEvent) => {
      if (
        evento.target instanceof HTMLElement &&
        evento.target.matches("input, textarea, select, [contenteditable=true]")
      )
        ultimoCampo.current = evento.target;
    };
    dialogo.addEventListener("focusin", lembrar);
    return () => dialogo.removeEventListener("focusin", lembrar);
  }, [dialogoRef]);
  const autorizado = useRef(false);
  const fechamentoPendente = useRef(false);
  const coberta = () =>
    typeof cliente.segurarJanelas === "function"
      ? cliente.segurarJanelas()
      : Boolean(cliente.segurarJanelas);
  const abrirPergunta = () => {
    if (perguntaAberta.current || atual.current.ocupado() || coberta()) return;
    const foco = document.activeElement;
    focoAnterior.current =
      foco instanceof HTMLElement &&
      foco.matches("input, textarea, select, [contenteditable=true]") &&
      dialogoRef.current?.contains(foco)
        ? foco
        : ultimoCampo.current;
    perguntaAberta.current = true;
    setPerguntando(true);
  };
  const { fechar: fecharHistorico, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () =>
      atual.current.ocupado() ||
      perguntaAberta.current ||
      (!autorizado.current && atual.current.mudou()),
    aoImpedirVolta: abrirPergunta,
    aoFechar,
  });
  useProtegerRascunho(() => !autorizado.current && atual.current.mudou());
  useLayoutEffect(() => {
    if (perguntando) continuarRef.current?.focus();
    else if (restaurarFoco.current) {
      restaurarFoco.current = false;
      const anterior = focoAnterior.current;
      (anterior?.isConnected
        ? anterior
        : dialogoRef.current?.querySelector<HTMLElement>("input, textarea, select")
      )?.focus();
    }
  }, [perguntando, dialogoRef]);
  const tentarFechar = () => {
    if (!fechamentoPendente.current || coberta() || atual.current.ocupado()) return;
    fechamentoPendente.current = false;
    fecharHistorico();
  };
  const tentarAtual = useRef(tentarFechar);
  tentarAtual.current = tentarFechar;
  useEffect(() => registro?.observar(() => tentarAtual.current()), [registro]);
  useEffect(() => {
    tentarAtual.current();
  });
  function fechar() {
    if (perguntaAberta.current || coberta() || atual.current.ocupado()) return;
    if (!autorizado.current && atual.current.mudou()) return abrirPergunta();
    fechamentoPendente.current = true;
    tentarFechar();
  }
  function continuar() {
    if (!perguntaAberta.current) return;
    perguntaAberta.current = false;
    restaurarFoco.current = true;
    setPerguntando(false);
  }
  function descartar() {
    if (coberta() || atual.current.ocupado()) return;
    autorizado.current = true;
    registro?.notificar();
    perguntaAberta.current = false;
    setPerguntando(false);
    fechamentoPendente.current = true;
    tentarFechar();
  }
  function salvo() {
    autorizado.current = true;
    registro?.notificar();
    perguntaAberta.current = false;
    setPerguntando(false);
    fechamentoPendente.current = true;
    tentarFechar();
  }
  return {
    fechar,
    finalizar,
    perguntando,
    continuarRef,
    continuar,
    descartar,
    salvo,
    perguntar: abrirPergunta,
  };
}

let saidaDoApp: symbol | null = null;

/** A casca já decidiu sair desta página por inteiro. */
export function navegarSemAvisoDeRascunho(navegar: () => void) {
  const saida = Symbol();
  saidaDoApp = saida;
  const eventos = new AbortController();
  const liberar = () => {
    eventos.abort();
    if (saidaDoApp === saida) saidaDoApp = null;
  };
  const opcoes = { once: true, signal: eventos.signal };
  window.addEventListener("pageshow", liberar, opcoes);
  // Uma saída interrompida deixa a tela editável. Texto novo volta a ser protegido.
  window.addEventListener("input", liberar, { ...opcoes, capture: true });
  window.addEventListener("beforeunload", () => setTimeout(liberar), opcoes);
  try {
    navegar();
  } catch (erro) {
    liberar();
    throw erro;
  }
}

/** O sinal só informa se há texto; o conteúdo fica exclusivamente na tela. */
export function useProtegerRascunho(ativo: boolean | (() => boolean)) {
  const janelas = useContext(ContextoDeJanelas);
  if (!janelas) throw new Error("Falta o ProvedorDoCliente em volta da tela.");
  const atual = useRef(ativo);
  atual.current = ativo;
  const ativoAgora = useCallback(
    () => (typeof atual.current === "function" ? atual.current() : atual.current),
    [],
  );
  useLayoutEffect(
    () => janelas.registrar({ segurada: () => false, temTexto: ativoAgora }),
    [janelas, ativoAgora],
  );
  useLayoutEffect(() => {
    atual.current = ativo;
    janelas.notificar();
    if (ativo === false) return;
    // Voltar para outro documento pode descarregar a página antes de a janela reagir.
    const proteger = (evento: BeforeUnloadEvent) => {
      if (saidaDoApp || !ativoAgora()) return;
      evento.preventDefault();
      evento.returnValue = true;
    };
    window.addEventListener("beforeunload", proteger);
    return () => window.removeEventListener("beforeunload", proteger);
  }, [janelas, ativo, ativoAgora]);
}

/** A mesma porta, que avisa quem pediu quando um comando é aplicado. */
const contandoEnvios = (porta: PortaDeDados, ouvintes: ReadonlySet<() => void>): PortaDeDados => ({
  ...porta,
  // No Mac é um leitor: copiar o valor de agora deixaria a conta antiga presa na porta.
  get conta() {
    return porta.conta;
  },
  async enviar(operacao) {
    const recibo = await porta.enviar(operacao);
    if (recibo.result === "applied") for (const ouvinte of ouvintes) ouvinte();
    return recibo;
  },
});

const ContextoDosEnvios = createContext<Set<() => void> | null>(null);

/** Para o que fica na tela e muda com um comando de outro módulo, como o número do sino. */
export function useDepoisDeEnviar(fazer: () => void) {
  const ouvintes = useContext(ContextoDosEnvios);
  useEffect(() => {
    ouvintes?.add(fazer);
    return () => void ouvintes?.delete(fazer);
  }, [ouvintes, fazer]);
}

export function useCliente(): Cliente {
  const cliente = useContext(Contexto);
  if (!cliente) throw new Error("Falta o ProvedorDoCliente em volta da tela.");
  return cliente;
}

export function ProvedorDoCliente({
  children,
  iniciais = {},
  ...cliente
}: Cliente & {
  children: ReactNode;
  /** Consultas já respondidas, por nome: a primeira pintura chega pronta. */
  iniciais?: Record<string, unknown>;
}) {
  const [endereco, setEndereco] = useState(cliente.navegacao.endereco);
  const [janelaDaPaginaAnterior] = useState(
    () => typeof window !== "undefined" && Boolean(history.state?.[MARCA_DA_JANELA]),
  );
  const [aguardandoHistorico, setAguardandoHistorico] = useState(false);
  const [janelas] = useState(() => cliente.registroDeJanelas ?? criarRegistroDeJanelas());
  const [memoria] = useState(criarMemoriaDaConta);
  const [ouvintes] = useState(() => new Set<() => void>());
  const porta = useMemo(() => contandoEnvios(cliente.dados, ouvintes), [cliente.dados, ouvintes]);
  const voltaDaPaginaPedida = useRef(false);
  useLayoutEffect(() => {
    if (!janelaDaPaginaAnterior || !history.state?.[MARCA_DA_JANELA]) return;
    setAguardandoHistorico(true);
    const enderecoDaRecarga = location.href;
    const parar = observarVolta((evento) => {
      parar();
      voltaDaPaginaPedida.current = true;
      // A entrada repetida da janela tem o mesmo endereço que o documento já carregou.
      if (location.href === enderecoDaRecarga) evento.stopImmediatePropagation();
      setEndereco(location.pathname);
      setAguardandoHistorico(false);
    });
    return () => {
      parar();
    };
  }, [janelaDaPaginaAnterior]);
  useEffect(() => {
    if (!aguardandoHistorico) return;
    let ativo = true;
    // Deixa o roteador terminar de instalar os efeitos antes da travessia. Ele pode
    // repetir por conta própria uma volta que aconteceu antes de começar a escutar.
    queueMicrotask(() => {
      if (!ativo || voltaDaPaginaPedida.current) return;
      voltaDaPaginaPedida.current = true;
      history.back();
    });
    return () => {
      ativo = false;
    };
  }, [aguardandoHistorico]);
  useEffect(
    () =>
      cliente.navegacao.observar?.((destino) => {
        if (!janelas.algumaSegurada()) setEndereco(destino);
      }),
    [cliente.navegacao, janelas],
  );
  const navegacao = {
    ...cliente.navegacao,
    endereco,
    irPara(destino: string) {
      cliente.navegacao.irPara(destino);
      if (destino.startsWith("/")) setEndereco(new URL(destino, location.href).pathname);
    },
  };
  const [consultas] = useState(() => {
    const novo = new QueryClient({
      defaultOptions: {
        // Sem rede, o pedido falha e a tela diz: não fica parado esperando a conexão voltar.
        queries: { networkMode: "always", retry: false },
      },
    });
    for (const [nome, dados] of Object.entries(iniciais)) {
      if (dados !== undefined) novo.setQueryData([nome], dados);
    }
    return novo;
  });
  // A biblioteca relê quando a aba volta a ser vista, não quando a janela volta à frente.
  useEffect(() => {
    const reler = () => void consultas.refetchQueries({ stale: true });
    window.addEventListener("focus", reler);
    return () => window.removeEventListener("focus", reler);
  }, [consultas]);
  if (aguardandoHistorico) return null;
  return (
    <Contexto.Provider value={{ ...cliente, dados: porta, navegacao }}>
      <QueryClientProvider client={consultas}>
        <ContextoDeJanelas.Provider value={janelas}>
          <ContextoDaMemoria.Provider value={memoria}>
            <GuardaDaMemoria />
            <AvisosDeLote />
            <ContextoDosEnvios.Provider value={ouvintes}>
              <GerenteDoDia>{children}</GerenteDoDia>
            </ContextoDosEnvios.Provider>
          </ContextoDaMemoria.Provider>
        </ContextoDeJanelas.Provider>
      </QueryClientProvider>
    </Contexto.Provider>
  );
}

/** O resultado continua visível ao trocar de tela; os títulos vivem só nesta memória. */
function AvisosDeLote() {
  const { dados } = useCliente();
  useSyncExternalStore(observarLotes, versaoDeLotes, () => 0);
  const avisos = avisosDaConta(dados.conta);
  useProtegerRascunho(avisos.some((aviso) => aviso.ativo));
  if (!avisos.length) return null;
  return (
    <aside aria-label="Andamento dos lotes">
      {avisos.map((aviso) => (
        <div key={aviso.id} role="status">
          <p>
            {aviso.acao}: {aviso.concluidos} de {aviso.total} processados
            {aviso.ativo ? "; envio em andamento" : ""}.
          </p>
          {aviso.falhas.length > 0 && (
            <>
              <p>Confira estes registros:</p>
              <ul>
                {aviso.falhas.map((item) => (
                  <li key={item.id}>
                    {item.titulo}
                    {item.naFila
                      ? ": guardado na fila deste Mac."
                      : ": sem confirmação ou recusado."}
                  </li>
                ))}
              </ul>
            </>
          )}
          {aviso.naoEnviados.length > 0 && (
            <>
              <p>Não enviados:</p>
              <ul>
                {aviso.naoEnviados.map((item) => (
                  <li key={item.id}>{item.titulo}</li>
                ))}
              </ul>
            </>
          )}
          {!aviso.ativo && (
            <button type="button" onClick={() => dispensarAvisoDeLote(dados.conta, aviso.id)}>
              Dispensar aviso de lote
            </button>
          )}
        </div>
      ))}
    </aside>
  );
}

/**
 * O temporizador nunca marca mais longe que isto: ele não conta o tempo em que o computador
 * dorme, e um prazo até a meia-noite dispararia horas depois.
 */
const CONFERIR_EM_NO_MAXIMO_MS = 60_000;

const ContextoDoDia = createContext<{
  dia: DiaCivil | null;
  registrar: (fuso: Fuso) => void;
} | null>(null);

/** Mantém um único temporizador, mesmo quando várias telas usam o dia. */
function GerenteDoDia({ children }: { children: ReactNode }) {
  const { relogio } = useCliente();
  const consultas = useQueryClient();
  const [regiao, setRegiao] = useState<Fuso | null>(null);
  const [dia, setDia] = useState<DiaCivil | null>(null);
  const registrar = useCallback(
    (fuso: Fuso) => setRegiao((atual) => (atual === fuso ? atual : fuso)),
    [],
  );
  useEffect(() => {
    if (!regiao) return;
    let visto = diaCivilDe(relogio.agora(), regiao);
    setDia(visto);
    let temporizador: ReturnType<typeof setTimeout>;
    const conferir = (reler: boolean) => {
      clearTimeout(temporizador);
      const agora = relogio.agora();
      const hoje = diaCivilDe(agora, regiao);
      if (hoje !== visto) {
        visto = hoje;
        setDia(hoje);
        if (reler)
          void consultas.invalidateQueries({
            predicate: (consulta) => consulta.meta?.mudaComDia !== false,
          });
      }
      const falta = Date.parse(intervaloDoDia(hoje, regiao).fim) - Date.parse(agora);
      temporizador = setTimeout(() => conferir(true), Math.min(falta, CONFERIR_EM_NO_MAXIMO_MS));
    };
    const aoFocar = () => conferir(false); // O provedor já relê ao receber foco.
    const aoVoltar = () => conferir(true);
    conferir(true);
    window.addEventListener("focus", aoFocar);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearTimeout(temporizador);
      window.removeEventListener("focus", aoFocar);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [regiao, relogio, consultas]);
  return <ContextoDoDia.Provider value={{ dia, registrar }}>{children}</ContextoDoDia.Provider>;
}

/** O dia civil usa o relógio da casca e compartilha a virada com as outras telas. */
export function useDiaDeHoje(fuso: Fuso | null): DiaCivil | null {
  const { relogio } = useCliente();
  const contexto = useContext(ContextoDoDia);
  if (!contexto) throw new Error("Falta o ProvedorDoCliente em volta da tela.");
  const { registrar, dia } = contexto;
  useEffect(() => {
    if (fuso) registrar(fuso);
  }, [fuso, registrar]);
  // Consumir o dia compartilhado faz a tela redesenhar na virada.
  void dia;
  return fuso ? diaCivilDe(relogio.agora(), fuso) : null;
}

const ConsultasDoBloco = createContext<Set<string> | null>(null);

/** Uma mudança que alcança tudo, como a do fuso da conta: cada leitura guardada é refeita. */
export function useRelerTudo() {
  const consultas = useQueryClient();
  return useCallback(() => consultas.invalidateQueries(), [consultas]);
}

/** Joga fora o que estava guardado destas leituras, e relê as que estão na tela. */
export function useEsquecer() {
  const consultas = useQueryClient();
  return useCallback(
    async (nomes: readonly string[]) => {
      await Promise.all(
        nomes.map((nome) => consultas.resetQueries({ queryKey: [nome], exact: true })),
      );
    },
    [consultas],
  );
}

/** Registra as consultas do bloco para reler somente elas depois de uma falha de desenho. */
export function ProvedorDeConsultasDoBloco({
  children,
}: {
  children: (reler: () => Promise<void>) => ReactNode;
}) {
  const [nomes] = useState(() => new Set<string>());
  const consultas = useQueryClient();
  const reler = async () => {
    await Promise.all(
      [...nomes].map((nome) => consultas.refetchQueries({ queryKey: [nome], type: "all" })),
    );
  };
  return <ConsultasDoBloco.Provider value={nomes}>{children(reler)}</ConsultasDoBloco.Provider>;
}

/** Liga uma leitura compartilhada à tentativa do bloco que a apresenta. */
export function useRegistrarConsultaDoBloco(nome: string) {
  useContext(ConsultasDoBloco)?.add(nome);
}

/** O serviço recusou porque a operação desligou a área (ADR 0076): a frase vem dele. */
const avisoDeDesligamento = (erro: unknown) =>
  erro instanceof FalhaDeDados && erro.codigo === "modulo_desligado" ? erro.message : null;

/** Sem repetir, e só das consultas que alguém está olhando. */
export function frasesDeDesligamento(cache: QueryCache): readonly string[] {
  const frases = cache
    .findAll()
    .filter((consulta) => consulta.getObserversCount() > 0)
    .map((consulta) => avisoDeDesligamento(consulta.state.error));
  return [...new Set(frases.filter((frase) => frase !== null))];
}

/**
 * As frases das consultas que estão na tela e acharam a área desligada. Somem sozinhas quando
 * elas voltam a responder.
 */
export function useAvisosDeDesligamento(): readonly string[] {
  const cache = useQueryClient().getQueryCache();
  // Um texto só: o retrato precisa ser o mesmo enquanto nada mudar.
  const ler = () => frasesDeDesligamento(cache).join("\n");
  const avisos = useSyncExternalStore((mudou) => cache.subscribe(mudou), ler, ler);
  return avisos ? avisos.split("\n") : [];
}

/** Se esta consulta achou a área desligada. Quem a usa continua montado, e ela volta a tentar. */
export function useConsultaDesligada(nome: string): boolean {
  const cache = useQueryClient().getQueryCache();
  const ler = () => avisoDeDesligamento(cache.find({ queryKey: [nome] })?.state.error) !== null;
  return useSyncExternalStore((mudou) => cache.subscribe(mudou), ler, ler);
}

/** Para quem grava algo que outra tela lê: as consultas citadas são lidas de novo. */
export function useRevalidar() {
  const consultas = useQueryClient();
  return useCallback(
    (nomes: readonly string[]) => {
      for (const nome of nomes) void consultas.invalidateQueries({ queryKey: [nome] });
    },
    [consultas],
  );
}

export function useConsulta<Dados>(
  nome: string,
  {
    validade = 0,
    mudaComDia = true,
    relerAoMontar = true,
    segurarEntrada = false,
    validar,
  }: {
    validade?: number;
    mudaComDia?: boolean;
    relerAoMontar?: boolean;
    /** Com a entrada automática ligada, mantém na tela o texto que ainda precisa ser salvo. */
    segurarEntrada?: boolean;
    validar?: (valor: unknown) => Dados;
  } = {},
) {
  const { dados: porta, navegacao, abrirEntradaAoPerderSessao = false } = useCliente();
  // É preciso registrar durante o desenho: ele pode lançar antes de montar efeitos.
  useRegistrarConsultaDoBloco(nome);
  const consultas = useQueryClient();
  const consulta = useQuery({
    queryKey: [nome],
    staleTime: validade,
    refetchOnMount: relerAoMontar,
    meta: { mudaComDia },
    queryFn: async () => {
      const valor = await porta.consultar(nome);
      return validar ? validar(valor) : (valor as Dados);
    },
    ...(validar && { select: validar }),
  });
  const [demorado, setDemorado] = useState(false);
  useEffect(() => {
    if (!consulta.isFetching) {
      setDemorado(false);
      return;
    }
    const prazo = setTimeout(() => setDemorado(true), 3_000);
    return () => clearTimeout(prazo);
  }, [consulta.isFetching]);
  const erro = consulta.error;
  const faltaSessao = erro instanceof FalhaDeDados && erro.codigo === "sem_sessao";
  useEffect(() => {
    if (abrirEntradaAoPerderSessao && faltaSessao && !segurarEntrada) {
      navegacao.irPara("entrada");
    }
  }, [abrirEntradaAoPerderSessao, faltaSessao, navegacao, segurarEntrada]);

  const revalidar = useCallback(
    () => consultas.invalidateQueries({ queryKey: [nome] }),
    [consultas, nome],
  );
  return {
    dados: consulta.data,
    erro,
    demorado,
    atualizadoEm: consulta.dataUpdatedAt || null,
    tentarDeNovo: () => void consulta.refetch(),
    /** O que está guardado agora, para quem age depois de uma espera. */
    ler: () => {
      const valor = consultas.getQueryData<Dados>([nome]);
      if (valor === undefined || !validar) return valor;
      try {
        return validar(valor);
      } catch {
        return undefined;
      }
    },
    /** Muda o que está na tela antes de o serviço responder. */
    alterar(mudanca: (atual: Dados) => Dados) {
      // Uma leitura em andamento traria o estado anterior por cima.
      void consultas.cancelQueries({ queryKey: [nome] });
      consultas.setQueryData<Dados>([nome], (atual) => (atual ? mudanca(atual) : atual));
    },
    revalidar,
  };
}
