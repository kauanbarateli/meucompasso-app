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
  const documento = { currentScript: { parentElement: tela }, addEventListener() {} };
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
