/** Registro temporário de diagnóstico, presente somente no roteiro. */
import type { Page } from "@playwright/test";

export async function registrarToque(page: Page) {
  const pedidos: { tipo: string; caminho: string; estado: number | string }[] = [];
  page.on("response", (resposta) => {
    const url = new URL(resposta.url());
    if (url.pathname.startsWith("/api/")) {
      pedidos.push({
        tipo: resposta.request().method(),
        caminho: url.pathname,
        estado: resposta.status(),
      });
    }
  });
  page.on("requestfailed", (pedido) => {
    const url = new URL(pedido.url());
    if (url.pathname.startsWith("/api/")) {
      pedidos.push({
        tipo: pedido.method(),
        caminho: url.pathname,
        estado: pedido.failure()?.errorText ?? "falhou",
      });
    }
  });
  await page.addInitScript(() => {
    type Registro = { instante: number; evento: string; dados: unknown };
    const janela = window as Window & {
      __registroDoToque?: Registro[];
      __appCliqueGuardado?: string | null;
    };
    const registro: Registro[] = [];
    janela.__registroDoToque = registro;
    const anotar = (evento: string, dados: unknown) => {
      registro.push({ instante: Math.round(performance.now()), evento, dados });
      if (registro.length > 200) registro.shift();
    };
    const estado = () => ({
      marca: Boolean(history.state?.__appJanela),
      cliqueGuardado: janela.__appCliqueGuardado ?? null,
      vigia: document.documentElement?.hasAttribute("data-vigia") ?? false,
      janelas: document.querySelectorAll('[role="dialog"], dialog[open]').length,
    });
    for (const tipo of ["pointerdown", "pointerup", "click", "submit", "popstate"]) {
      window.addEventListener(
        tipo,
        (evento) => {
          const elemento = evento.target instanceof Element ? evento.target : null;
          const botao = elemento?.closest("button, input, form");
          const dados = {
            ...estado(),
            alvo: botao?.tagName ?? elemento?.tagName ?? null,
            antesDaCarga: botao?.getAttribute("data-antes-da-carga") ?? null,
            desabilitado: botao?.hasAttribute("disabled") ?? false,
            emJanela: Boolean(elemento?.closest('[role="dialog"], dialog')),
            confiavel: evento.isTrusted,
            cancelado: evento.defaultPrevented,
          };
          anotar(`${tipo}:captura`, dados);
          queueMicrotask(() =>
            anotar(`${tipo}:fim`, { ...estado(), cancelado: evento.defaultPrevented }),
          );
        },
        true,
      );
      window.addEventListener(tipo, (evento) =>
        anotar(`${tipo}:propagou`, { ...estado(), cancelado: evento.defaultPrevented }),
      );
    }
    for (const metodo of ["pushState", "replaceState"] as const) {
      const original = history[metodo].bind(history);
      history[metodo] = (dados: unknown, naoUsado: string, url?: string | URL | null) => {
        anotar(metodo, {
          ...estado(),
          novaMarca: Boolean((dados as { __appJanela?: unknown } | null)?.__appJanela),
        });
        original(dados, naoUsado, url);
      };
    }
    window.addEventListener(
      "DOMContentLoaded",
      () => {
        const observador = new MutationObserver((alteracoes) => {
          for (const alteracao of alteracoes) {
            if (alteracao.type === "attributes") {
              const elemento = alteracao.target as Element;
              if (
                alteracao.attributeName === "data-vigia" ||
                elemento.matches('button, [role="dialog"], dialog')
              ) {
                anotar("atributo", {
                  ...estado(),
                  nome: alteracao.attributeName,
                  presente: elemento.hasAttribute(alteracao.attributeName ?? ""),
                });
              }
            } else if (
              [...alteracao.addedNodes, ...alteracao.removedNodes].some(
                (no) =>
                  no instanceof Element &&
                  (no.matches('[role="dialog"], dialog') ||
                    Boolean(no.querySelector('[role="dialog"], dialog'))),
              )
            ) {
              anotar("janelas alteradas", estado());
            }
          }
        });
        observador.observe(document.documentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["data-vigia", "data-antes-da-carga", "disabled", "open"],
        });
      },
      { once: true },
    );
  });
  return async (acao: () => Promise<void>) => {
    try {
      await acao();
    } catch (erro) {
      const registro = await page.evaluate(
        () => (window as Window & { __registroDoToque?: unknown }).__registroDoToque ?? [],
      );
      throw new Error(`Registro temporário do toque: ${JSON.stringify({ registro, pedidos })}`, {
        cause: erro,
      });
    }
  };
}
