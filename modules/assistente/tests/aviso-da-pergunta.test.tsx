import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { AjustesDaIa } from "../contrato.ts";
import { AvisoDasFontes } from "../lib/janela-perguntar.tsx";

it("mostra o fornecedor e apenas as fontes que a pergunta pode consultar", () => {
  const ajustes: AjustesDaIa = {
    status: "disponivel",
    policy: "sintetica",
    provider: "Fornecedor sintético",
    retention: "Nenhuma",
    renews_at: null,
    timezone: "UTC",
    sources: [
      {
        source: { module: "notas" },
        label: "Notas",
        data: "Notas encontradas",
        authorized: true,
        available: true,
        permission: null,
      },
      {
        source: { module: "arquivos" },
        label: "Arquivos",
        data: "Documentos",
        authorized: true,
        available: true,
        permission: null,
      },
      {
        source: { module: "tarefas" },
        label: "Tarefas",
        data: "Tarefas",
        authorized: false,
        available: true,
        permission: null,
      },
    ],
  };
  const tela = renderToStaticMarkup(<AvisoDasFontes ajustes={ajustes} />);
  expect(tela).toContain("Fornecedor sintético");
  expect(tela).toContain("Notas encontradas");
  expect(tela).not.toContain("Documentos");
  expect(tela).not.toContain("Tarefas");
  expect(
    renderToStaticMarkup(<AvisoDasFontes ajustes={{ ...ajustes, provider: null }} />),
  ).toContain("não há fornecedor configurado");
});
