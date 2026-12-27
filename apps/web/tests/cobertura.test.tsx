/** O número do pedido vai no estilo e no trecho: a política de conteúdo libera os dois. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PaginaComConta } from "../telas/cobertura.tsx";

it("leva o número do pedido ao estilo e ao trecho, e nasce coberta", () => {
  const html = renderToStaticMarkup(<PaginaComConta numero="n1">conteúdo</PaginaComConta>);

  expect(html).toContain('<div data-com-conta="" data-sessao-por-conferir="">');
  expect(html).toContain('<style nonce="n1">');
  expect(html).toContain('<script nonce="n1">');
});
