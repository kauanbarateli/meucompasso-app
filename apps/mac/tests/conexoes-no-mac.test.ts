/** A chave se cola no próprio app (ADR 0145); os outros serviços são conectados no navegador. */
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

const CLICKUP = { servico: "clickup", nome: "ClickUp", descricao: "Tarefas", entrada: "chave" };

function paginaDeConexoes(servicos: readonly object[]) {
  const secao = SECOES.find((candidata) => candidata.id === "conexoes");
  const contas = { servicos, conexoes: [], conectando: [] };
  return renderToStaticMarkup(
    createElement(
      ProvedorDoCliente,
      { ...cliente, iniciais: { contasConectadas: contas } },
      createElement(secao?.Secao ?? "div"),
    ),
  );
}

it("Conexões na página do Mac não manda ao navegador quem só precisa colar a chave", () => {
  const pagina = paginaDeConexoes([CLICKUP]);

  expect(pagina).toContain("Conectar serviço");
  expect(pagina).not.toContain("navegador");
  expect(pagina).not.toMatch(/<button[^>]* disabled=""/);
  // O campo só aparece na janela, depois do clique.
  expect(pagina).not.toContain("<input");
});

it("Conexões na página do Mac diz qual serviço ainda se conecta no navegador", () => {
  const pagina = paginaDeConexoes([
    CLICKUP,
    { servico: "google", nome: "Google", descricao: "Agenda", entrada: "autorizacao" },
  ]);

  expect(pagina).toContain(
    "A conexão com Google é feita no navegador, e a conta aparece aqui depois.",
  );
});
