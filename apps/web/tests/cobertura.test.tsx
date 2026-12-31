/** O número do pedido vai no estilo e no trecho: a política de conteúdo libera os dois. */
import { runInNewContext } from "node:vm";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PaginaComConta } from "../telas/cobertura.tsx";

it("leva o número do pedido ao estilo e ao trecho, e nasce coberta", () => {
  const html = renderToStaticMarkup(<PaginaComConta numero="n1">conteúdo</PaginaComConta>);

  expect(html).toContain('<div data-com-conta="" data-sessao-por-conferir="">');
  expect(html).toContain('<style nonce="n1">');
  expect(html).toContain('<script nonce="n1">');
});

it("deixa uma janela protegida segurar a volta antes do roteador", () => {
  const html = renderToStaticMarkup(<PaginaComConta numero="n1">conteúdo</PaginaComConta>);
  const trecho = html.match(/<script nonce="n1">([\s\S]+?)<\/script>/)?.[1];
  expect(trecho).toBeDefined();

  const janela = new EventTarget() as EventTarget & {
    __appVoltas?: Set<(evento: Event) => void>;
  };
  const tela = { removeAttribute() {} };
  const documento = {
    currentScript: { parentElement: tela },
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
  runInNewContext(trecho ?? "", { document: documento, window: janela });

  const passos: string[] = [];
  janela.addEventListener("popstate", () => passos.push("roteador"));
  const segurar = (evento: Event) => {
    passos.push("janela");
    evento.stopImmediatePropagation();
  };
  janela.__appVoltas?.add(segurar);
  janela.dispatchEvent(new Event("popstate"));
  janela.dispatchEvent(new Event("popstate"));
  janela.__appVoltas?.delete(segurar);
  janela.dispatchEvent(new Event("popstate"));

  expect(passos).toEqual(["janela", "janela", "roteador"]);
});

it("espera o histórico de uma janela antiga antes de mostrar a página recarregada", () => {
  const html = renderToStaticMarkup(<PaginaComConta>conteúdo</PaginaComConta>);
  const trecho = html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  expect(trecho).toBeDefined();

  const removidas: string[] = [];
  const tela = {
    removeAttribute(marca: string) {
      removidas.push(marca);
    },
  };
  const documento = {
    currentScript: { parentElement: tela },
    visibilityState: "visible",
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
  const executar = (state: object | null) => {
    const janela = Object.assign(new EventTarget(), { history: { state } });
    runInNewContext(trecho ?? "", { document: documento, window: janela });
  };
  executar({ __appJanela: "da-pagina-anterior" });
  expect(removidas).toEqual([]);
  executar(null);
  expect(removidas).toEqual(["data-sessao-por-conferir"]);
});

it("entrega o aviso oculto com um botão que pode recarregar antes do React", () => {
  const html = renderToStaticMarkup(<PaginaComConta numero="n1">conteúdo</PaginaComConta>);
  expect(html).toMatch(/<section[^>]+hidden=""[^>]+data-aviso-de-inicio=""/);
  expect(html).toContain("Recarregar a página</button>");
  expect(html.match(/<script\b/g)).toHaveLength(1);
});

it("isola a conta enquanto o aviso de início está visível", () => {
  const html = renderToStaticMarkup(<PaginaComConta>conteúdo</PaginaComConta>);
  const trecho = html.match(/<script>([\s\S]+?)<\/script>/)?.[1] ?? "";
  const marcas = new Set<string>();
  const tela = {
    isConnected: true,
    setAttribute(marca: string) {
      marcas.add(marca);
    },
    removeAttribute(marca: string) {
      marcas.delete(marca);
    },
  };
  const botao = { addEventListener() {}, focus() {} };
  const aviso = { hidden: true, querySelector: () => botao };
  let prazo = () => {};
  const janela = Object.assign(new EventTarget(), {
    history: { state: null },
    setTimeout: (acao: () => void) => {
      prazo = acao;
    },
  });
  const documento = {
    currentScript: { parentElement: tela },
    visibilityState: "visible",
    documentElement: { hasAttribute: () => false },
    addEventListener() {},
    querySelector: () => aviso,
    querySelectorAll: () => [tela],
  };
  runInNewContext(trecho, { document: documento, window: janela });
  prazo();
  expect(aviso.hidden).toBe(false);
  expect(marcas.has("inert")).toBe(true);
});
