/** No app não se cola chave: a seção mostra as contas e manda conectar no navegador. */
import { instante } from "@app/base/tempo";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SECOES } from "../pacote/painel.tsx";

const cliente = {
  dados: { conta: "conta-sintetica", consultar: () => new Promise(() => {}) },
  navegacao: { endereco: "/ajustes/conexoes", irPara: () => {} },
  relogio: { agora: () => instante("2026-12-27T15:00:00.000Z") },
  ids: { novo: () => "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31" },
} as unknown as ComponentProps<typeof ProvedorDoCliente>;

it("Conexões na página do Mac leva a conectar no navegador e diz onde se cola a chave", () => {
  const secao = SECOES.find((candidata) => candidata.id === "conexoes");
  const contas = {
    servicos: [{ servico: "clickup", nome: "ClickUp", descricao: "Tarefas", entrada: "chave" }],
    conexoes: [],
    conectando: [],
  };
  const pagina = renderToStaticMarkup(
    createElement(
      ProvedorDoCliente,
      { ...cliente, iniciais: { contasConectadas: contas } },
      createElement(secao?.Secao ?? "div"),
    ),
  );

  expect(pagina).toContain("A conexão é feita no navegador, e a conta aparece aqui depois.");
  expect(pagina).toContain("A chave do ClickUp é colada lá.");
  expect(pagina).toContain("Conectar serviço");
  expect(pagina).not.toMatch(/<button[^>]* disabled=""/);
  expect(pagina).not.toContain("<input");
});
