/** Privacidade e termos no rodapé da página pública, da entrada e do cadastro. */
import { CriarConta, Entrada } from "@app/conta/interface";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PaginaPublica } from "../telas/conheca/pagina-publica.tsx";

const rodape = (pagina: string) => pagina.match(/<footer[\s\S]*?<\/footer>/)?.[0] ?? "";

it.each([
  ["na página pública", () => <PaginaPublica />],
  ["na entrada", () => <Entrada nome="Produto" frase={null} criarConta entrar={vi.fn()} />],
  [
    "no cadastro",
    () => <CriarConta nome="Produto" frase={null} textos={{}} documentos={null} criar={vi.fn()} />,
  ],
])("leva aos dois textos pelo rodapé %s", (_, pagina) => {
  const trecho = rodape(renderToStaticMarkup(pagina()));
  expect(trecho).toContain('href="/privacidade"');
  expect(trecho).toContain('href="/termos"');
});

it("no cadastro, abre em outra aba, para não perder o que foi digitado", () => {
  const trecho = rodape(
    renderToStaticMarkup(
      <CriarConta nome="Produto" frase={null} textos={{}} documentos={null} criar={vi.fn()} />,
    ),
  );
  expect(trecho.match(/target="_blank"/g)).toHaveLength(2);
});
