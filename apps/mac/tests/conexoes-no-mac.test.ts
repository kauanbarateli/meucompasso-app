/** No Mac não se conecta serviço: a seção diz onde fazer isso e não chama o serviço. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SECOES } from "../pacote/painel.tsx";

it("Conexões na página do Mac manda abrir Ajustes no navegador", () => {
  const secao = SECOES.find((candidata) => candidata.id === "conexoes");
  // Sem o provedor do cliente: uma seção que consultasse o serviço falharia aqui.
  const pagina = renderToStaticMarkup(createElement(secao?.Secao ?? "div"));

  expect(pagina).toContain("Para conectar um serviço, abra Ajustes no navegador.");
  expect(pagina).toMatch(/<button[^>]* disabled=""/);
});
