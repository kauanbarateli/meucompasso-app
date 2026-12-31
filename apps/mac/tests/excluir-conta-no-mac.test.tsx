/** O app não recebe a senha da conta: a seção diz onde excluir e não chama o serviço. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SECOES } from "../pacote/painel.tsx";

it("Excluir minha conta, no Mac, diz que a exclusão é feita no navegador", () => {
  const secao = SECOES.find(({ id }) => id === "excluir-conta");
  expect(secao?.endereco).toBe("/ajustes/excluir-conta");
  // Sem o provedor do cliente: uma seção que consultasse o serviço falharia aqui.
  const Secao = secao?.Secao ?? (() => null);
  const pagina = renderToStaticMarkup(<Secao />);

  expect(pagina).toContain("Excluir minha conta");
  expect(pagina).toContain("A exclusão é feita no navegador, porque pede a sua senha.");
  expect(pagina).not.toContain("<input");
});
