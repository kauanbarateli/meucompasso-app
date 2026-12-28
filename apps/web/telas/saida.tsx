"use client";

/**
 * Sair vale para o navegador inteiro: a aba que sai limpa o que guardou e avisa as outras, e a
 * aba que esteve guardada confere a sessão antes de mostrar qualquer coisa.
 *
 * Cobrir não é descartar. Saída de propósito descarta, e nada volta. Sessão recusada pausa: a
 * tela fica coberta sem perder o que foi escrito, e só a conta dela a reabre.
 */
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { navegarSemAvisoDeRascunho } from "@app/cliente/interface";
import { esquecerEnvios } from "@app/tarefas/interface";
import { Botao } from "@app/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { esquecerDoAplicativo } from "./marca-do-aplicativo.ts";
import { esquecerPrimeirosEnvios } from "./primeiro-envio.ts";
import { limparNaSaida, prepararLimpezaDaSaida } from "./rascunhos-web.ts";
import "./saida.css";

const CANAL = "saida";

const ouvintesDaCobertura = new Set<() => void>();
/** A casca avisa o registro de janelas quando a proteção muda. */
export function observarCobertura(ouvinte: () => void) {
  ouvintesDaCobertura.add(ouvinte);
  return () => {
    ouvintesDaCobertura.delete(ouvinte);
  };
}

/** Coberta, a página não mostra nada, nem a janela aberta por cima dela. */
const cobrir = (coberta: boolean) => {
  const telas = document.querySelectorAll("[data-com-conta]");
  // A tela do aceite não mostra dado nem tem vigia, e não nasce coberta: ao sair, cobre a raiz.
  for (const tela of telas.length ? telas : [document.documentElement]) {
    tela.toggleAttribute("data-sessao-por-conferir", coberta);
  }
  for (const ouvinte of ouvintesDaCobertura) ouvinte();
};
export const estaCoberta = () =>
  document.querySelector("[data-com-conta][data-sessao-por-conferir]") !== null;

/**
 * Estado final: descartada, a página não volta a mostrar nada até deixar de existir. Vive fora
 * do vigia, que pode sair ou renascer na mesma página.
 */
let descartada = false;

/** O serviço recusou a sessão desta página, e ela ainda não voltou a valer. */
let pausada = false;
/** O que o vigia faz quando a tela pausa. */
let aoPausar: (() => void) | null = null;

/** Coberta, sem limpar nada: quem escreveu continua com o texto depois de entrar. */
function pausar() {
  if (descartada) return;
  pausada = true;
  cobrir(true);
  aoPausar?.();
}

/**
 * A porta de dados de quem tem conta: a recusa da sessão, venha do vigia, de um bloco ou de uma
 * gravação, pausa a tela. É o único lugar.
 */
export function pausandoSemSessao(dados: PortaDeDados): PortaDeDados {
  async function atento<Resposta>(pedido: Promise<Resposta>) {
    try {
      return await pedido;
    } catch (erro) {
      if (erro instanceof FalhaDeDados && erro.codigo === "conta_suspensa") {
        cobrir(true);
        window.location.replace("/conta-suspensa");
      }
      if (erro instanceof FalhaDeDados && erro.codigo === "sem_sessao") pausar();
      throw erro;
    }
  }
  const consultarComCorpo = dados.consultarComCorpo;
  return {
    ...dados,
    ...(consultarComCorpo && {
      consultarComCorpo: (nome: string, entrada: unknown) =>
        atento(consultarComCorpo(nome, entrada)),
    }),
    consultar: (nome, parametros) => atento(dados.consultar(nome, parametros)),
    enviar: (operacao) => atento(dados.enviar(operacao)),
  };
}

/** Esta conta acabou nesta página: cobre, limpa e sai. Vale o primeiro destino. */
function descartar(navegar: () => void) {
  if (descartada) return;
  descartada = true;
  cobrir(true);
  esquecerEnvios();
  esquecerPrimeirosEnvios();
  esquecerDoAplicativo();
  // Voltar pelo histórico traz a página descartada: sai de novo, sem consultar.
  window.addEventListener("pageshow", (evento) => {
    if (evento.persisted) navegarSemAvisoDeRascunho(() => window.location.replace("/entrar"));
  });
  navegarSemAvisoDeRascunho(navegar);
}

/** O aviso do HTML cede lugar à conta conferida ou ao aviso da sessão. */
function retirarAvisoDeInicio() {
  const aviso = document.querySelector<HTMLElement>("[data-aviso-de-inicio]");
  if (aviso) aviso.hidden = true;
  for (const tela of document.querySelectorAll("[data-com-conta][inert]")) {
    tela.removeAttribute("inert");
  }
}

/** O único lugar que descobre a página. */
function descobrir(desta: number, atual: number) {
  if (descartada || desta !== atual || document.visibilityState !== "visible") return false;
  pausada = false;
  retirarAvisoDeInicio();
  cobrir(false);
  return true;
}

/**
 * Um canal por página: quem manda o aviso não o recebe, e a aba que sai tem um destino só.
 */
let canal: BroadcastChannel | undefined;
const canalDeSaida = () => {
  canal ??= new BroadcastChannel(CANAL);
  return canal;
};

export function FormularioDeSair({ conta }: { conta: string }) {
  const [falha, setFalha] = useState(false);
  async function sair(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const formulario = evento.currentTarget;
    setFalha(false);
    const preparo = await prepararLimpezaDaSaida();
    let sessaoEncerrada = false;
    try {
      const resposta = await fetch("/api/sair", {
        method: "POST",
        body: new URLSearchParams({ conta }),
      });
      // Outra conta entrou neste navegador: nada saiu, e a tela se refaz para ela.
      if (resposta.url.includes("erro=conta")) {
        descartar(() => window.location.assign(resposta.url));
        return;
      }
      if (resposta.status === 401) sessaoEncerrada = true;
      else if (!resposta.ok) {
        setFalha(true);
        return;
      }
    } catch {
      // Sem confirmação, o envio simples mostra o que aconteceu.
      descartar(() => formulario.submit());
      return;
    }
    await limparNaSaida(preparo);
    canalDeSaida().postMessage(conta);
    descartar(() => window.location.replace(sessaoEncerrada ? "/entrar" : "/"));
  }
  // Sem JavaScript, é um formulário comum.
  return (
    <form method="post" action="/api/sair" className="entrada-formulario" onSubmit={sair}>
      <input type="hidden" name="conta" value={conta} />
      <Botao type="submit" variante="contorno">
        Sair
      </Botao>
      {falha && (
        <p role="alert" className="erro">
          Não foi possível sair. Tente de novo.
        </p>
      )}
    </form>
  );
}

/** O que aparece por cima da tela coberta. */
type Aviso = "sessao" | "sem_resposta" | null;

export function VigiaDaSessao({ conta, dados }: { conta: string; dados: PortaDeDados }) {
  const [mostrado, setMostrado] = useState<Aviso>(null);
  const aviso = useRef<HTMLDialogElement>(null);
  const conferir = useRef(async () => {});

  useEffect(() => {
    let foco: WeakRef<HTMLElement> | null = null;
    // Cada vez que a tela é coberta, a conferência anterior deixa de valer: uma confirmação
    // pedida antes pode chegar depois de a sessão ter acabado.
    let vez = 0;
    const guardar = () => {
      vez += 1;
      // Com o aviso na frente, o foco a devolver continua sendo o de antes dele.
      const atual = document.activeElement;
      if (!aviso.current?.contains(atual) && atual instanceof HTMLElement)
        foco ??= new WeakRef(atual);
      cobrir(true);
    };
    aoPausar = () => {
      guardar();
      setMostrado("sessao");
    };
    conferir.current = async () => {
      if (descartada) return;
      guardar();
      const desta = vez;
      const devolver = () => {
        if (!descobrir(desta, vez)) return;
        // Fechado antes de devolver o foco: atrás de uma janela modal nada o recebe.
        aviso.current?.close();
        setMostrado(null);
        const anterior = foco?.deref();
        foco = null;
        if (anterior?.isConnected) anterior.focus();
      };
      try {
        await dados.consultar("minhaConta");
      } catch (erro) {
        if (!(erro instanceof FalhaDeDados)) throw erro;
        // Sem sessão a porta já pausou. Pausada, o aviso da sessão é o que fica.
        if (desta !== vez || descartada || pausada) return;
        if (erro.codigo === "aceite_pendente") {
          // A recusa confirma a mesma sessão; o registro decide quando abrir o aceite.
          devolver();
        } else setMostrado("sem_resposta");
        return;
      }
      devolver();
    };
    const aoMudar = () => {
      if (document.visibilityState === "visible") void conferir.current();
      else guardar();
    };
    // Voltar pelo histórico traz a página como estava, sem passar pelo serviço.
    const aoVoltar = (evento: PageTransitionEvent) => {
      if (evento.persisted) void conferir.current();
    };
    // A entrada pode ter sido feita em outra janela, sem esta aba deixar de estar visível.
    const aoFocar = () => {
      if (pausada) void conferir.current();
    };
    // Coberta, a tecla Escape não age: ela fecharia a janela de baixo, e o texto com ela.
    const segurarEscape = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      if (!estaCoberta()) return;
      evento.preventDefault();
      evento.stopPropagation();
    };
    const ouvir = ({ data }: MessageEvent) => {
      if (data !== conta) return;
      setMostrado(null);
      descartar(() => window.location.replace("/entrar"));
    };
    canalDeSaida().addEventListener("message", ouvir);
    document.addEventListener("visibilitychange", aoMudar);
    window.addEventListener("pagehide", guardar);
    window.addEventListener("pageshow", aoVoltar);
    window.addEventListener("focus", aoFocar);
    window.addEventListener("keydown", segurarEscape, true);
    // Recusada antes de o vigia ligar.
    if (pausada) setMostrado("sessao");
    // Ainda coberta, como nasceu ou como um vigia anterior a deixou: confere antes de descobrir.
    if (estaCoberta()) void conferir.current();
    // Daqui em diante a volta à aba é conferida; o roteiro espera por esta marca.
    document.documentElement.setAttribute("data-vigia", "");
    return () => {
      document.documentElement.removeAttribute("data-vigia");
      vez += 1;
      aoPausar = null;
      canalDeSaida().removeEventListener("message", ouvir);
      document.removeEventListener("visibilitychange", aoMudar);
      window.removeEventListener("pagehide", guardar);
      window.removeEventListener("pageshow", aoVoltar);
      window.removeEventListener("focus", aoFocar);
      window.removeEventListener("keydown", segurarEscape, true);
    };
  }, [conta, dados]);

  // Janela modal: fica por cima e recebe o clique mesmo com outra aberta.
  const abrir = () => {
    if (aviso.current && !aviso.current.open) {
      const atual = document.activeElement;
      if (atual instanceof HTMLElement && atual.closest("[data-sem-retorno-de-foco]")) atual.blur();
      aviso.current.showModal();
    }
  };
  useEffect(() => {
    if (mostrado) {
      retirarAvisoDeInicio();
      abrir();
    }
  });

  // Só existe quando aparece: a página não guarda uma janela fechada.
  if (!mostrado) return null;
  return (
    <dialog
      ref={aviso}
      className="bloco aviso-da-sessao"
      // Com a tela coberta o aviso não se fecha: a tecla Escape alcançaria a janela de baixo.
      onCancel={(evento) => evento.preventDefault()}
      onClose={() => {
        if (estaCoberta()) abrir();
      }}
    >
      {mostrado === "sessao" ? (
        <>
          <p>A sessão acabou. Entre de novo para continuar.</p>
          {/* Em outra aba, para não derrubar esta página e o que está escrito nela. */}
          <Botao onClick={() => window.open("/entrar", "_blank", "noopener")}>Entrar</Botao>
          <Botao
            variante="contorno"
            onClick={() => {
              setMostrado(null);
              descartar(() => window.location.replace("/entrar"));
            }}
          >
            Sair desta página
          </Botao>
        </>
      ) : (
        <>
          <p>Sem resposta. Confira a conexão.</p>
          <Botao variante="contorno" onClick={() => void conferir.current()}>
            Tentar de novo
          </Botao>
        </>
      )}
    </dialog>
  );
}
