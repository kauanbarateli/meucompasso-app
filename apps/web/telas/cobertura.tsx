/**
 * Coberta é como a página com conta nasce. A marca vem escrita pelo serviço, a regra que
 * esconde e o trecho que a tira vão no próprio HTML: sem o arquivo de estilo, sem JavaScript ou
 * com o trecho falhando, nada da conta aparece. Depois de o React ligar, quem cobre e descobre
 * é o vigia (`saida.tsx`).
 */
import { Bloco, Botao } from "@app/ui";
import type { ReactNode } from "react";
import "./saida.css";

/** Vale elemento por elemento: a janela modal se declara visível por conta própria. */
const ESCONDER = [
  "[data-com-conta]{display:contents}",
  "[data-com-conta][inert],[data-com-conta][inert] *{visibility:hidden!important}",
  "[data-sessao-por-conferir],[data-sessao-por-conferir] *:not(.aviso-da-sessao,.aviso-da-sessao *){visibility:hidden!important}",
  "[data-sessao-por-conferir] .aviso-da-sessao{visibility:visible}",
].join("");

/** Primeiro liga o que cobre; tirar a marca é o último passo. */
const PREPARAR = `(function () {
  // Precisa escutar antes do roteador, que já começa a trocar a tela no popstate.
  if (!window.__appVoltas) {
    var voltas = window.__appVoltas = new Set();
    window.addEventListener("popstate", function (evento) {
      for (var ouvir of voltas) {
        ouvir(evento);
        if (evento.cancelBubble) break;
      }
    }, true);
  }
  // Clique num controle que ainda não ligou fica guardado, e a peça o repete quando o código chega
  // (\`useCliqueAntesDaCarga\`, em @app/ui). Entre os botões vale o último, e outro botão ou link
  // desiste. Cada caixa guarda a marcação pedida, sem desistir por cliques noutro lugar.
  window.addEventListener("click", function (evento) {
    var alvo = evento.target.closest && evento.target.closest("a[href],button,input[type=checkbox]");
    if (!alvo) return;
    var chave = alvo.getAttribute("data-antes-da-carga");
    if (alvo.type === "checkbox") {
      if (chave === null) return;
      // Aqui a caixa já mostra o que foi pedido; anular o clique a devolve ao que era.
      (window.__appMarcasGuardadas || (window.__appMarcasGuardadas = {}))[chave] = alvo.checked;
      alvo.setAttribute("data-clique-guardado", "");
    } else {
      window.__appCliqueGuardado = chave;
      if (chave === null) return;
    }
    evento.preventDefault();
    evento.stopPropagation();
  }, true);
  var tela = document.currentScript.parentElement;
  var cobrir = function () {
    var telas = document.querySelectorAll("[data-com-conta]");
    for (var i = 0; i < telas.length; i += 1) telas[i].setAttribute("data-sessao-por-conferir", "");
  };
  var aoMudar = function () {
    if (document.visibilityState !== "visible") cobrir();
  };
  document.addEventListener("visibilitychange", aoMudar);
  window.addEventListener("pagehide", cobrir);
  window.addEventListener("pageshow", function (evento) {
    if (evento.persisted) cobrir();
  });
  var aviso = document.querySelector("[data-aviso-de-inicio]");
  if (aviso) {
    var recarregar = aviso.querySelector("button");
    recarregar.addEventListener("click", function () {
      window.location.reload();
    });
    window.setTimeout(function () {
      if (!tela.isConnected || document.documentElement.hasAttribute("data-vigia")) return;
      cobrir();
      var telas = document.querySelectorAll("[data-com-conta]");
      for (var i = 0; i < telas.length; i += 1) telas[i].setAttribute("inert", "");
      aviso.hidden = false;
      recarregar.focus();
    }, 10000);
  }
  // A página recarregada só volta a aparecer quando o cliente assentar a entrada da janela.
  if (document.visibilityState === "visible" && !window.history?.state?.__appJanela) {
    tela.removeAttribute("data-sessao-por-conferir");
  }
})();`;

/** Envolve o que é da conta. `numero` é o do pedido, quando houver política de conteúdo. */
export function PaginaComConta({
  numero,
  children,
}: {
  numero?: string | undefined;
  children: ReactNode;
}) {
  return (
    <>
      <noscript>
        <p>O aplicativo precisa do JavaScript para abrir.</p>
      </noscript>
      <section
        hidden
        data-aviso-de-inicio=""
        aria-label="Carregamento da página"
        suppressHydrationWarning
      >
        <Bloco titulo="A página demorou para abrir">
          <p role="alert">Confira sua conexão e recarregue a página para tentar de novo.</p>
          <Botao>Recarregar a página</Botao>
        </Bloco>
      </section>
      <div data-com-conta="" data-sessao-por-conferir="" suppressHydrationWarning>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: texto fixo deste arquivo. */}
        <style nonce={numero} dangerouslySetInnerHTML={{ __html: ESCONDER }} />
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: texto fixo deste arquivo. */}
        <script nonce={numero} dangerouslySetInnerHTML={{ __html: PREPARAR }} />
        {children}
      </div>
    </>
  );
}
