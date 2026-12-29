import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BaixarDadosNoMac } from "../pacote/baixar-dados.tsx";
import { SECOES } from "../pacote/painel.tsx";

it("explica o limite da cópia local e onde pedir todos os dados", () => {
  const secao = SECOES.find(({ id }) => id === "baixar-dados");
  expect(secao?.endereco).toBe("/ajustes/baixar-dados");
  const texto = renderToStaticMarkup(<BaixarDadosNoMac />);
  expect(texto).toContain("somente as tarefas disponíveis neste Mac");
  expect(texto).toContain("abra Ajustes no navegador");
});
