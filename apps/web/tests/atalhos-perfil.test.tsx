import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const { consulta } = vi.hoisted(() => ({ consulta: vi.fn() }));
vi.mock("@app/cliente/interface", () => ({ useConsulta: consulta, useCliente: () => ({}) }));

import { AtalhosDoPerfil } from "@app/conta/interface";

it("não monta rodapé quando não há nenhum link configurado", () => {
  consulta.mockReturnValue({
    dados: {
      links: [
        { type: "portfolio", url: null },
        { type: "linkedin", url: null },
        { type: "instagram", url: null },
      ],
    },
  });
  expect(renderToStaticMarkup(<AtalhosDoPerfil />)).toBe("");
});

it("mostra apenas os links configurados na ordem salva, sem acesso à origem", () => {
  consulta.mockReturnValue({
    dados: {
      links: [
        { type: "instagram", url: "https://instagram.com/pessoa" },
        { type: "portfolio", url: "https://exemplo.invalid/" },
        { type: "linkedin", url: null },
      ],
    },
  });
  const html = renderToStaticMarkup(<AtalhosDoPerfil />);
  expect(html.indexOf("Instagram")).toBeLessThan(html.indexOf("Portfólio"));
  expect(html).not.toContain("LinkedIn");
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noopener noreferrer"');
  expect(html).toMatch(/referrerpolicy="no-referrer"/i);
});
