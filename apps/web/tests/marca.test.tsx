import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Assinatura } from "../telas/assinatura.tsx";

describe("assinatura configurável", () => {
  it("entrega a imagem e o nome já no HTML, com espaço reservado", () => {
    const html = renderToStaticMarkup(
      <Assinatura nome="Produto Sintético" endereco="./outra-marca.svg" />,
    );
    expect(html).toContain("<img");
    expect(html).toContain('src="/outra-marca.svg"');
    expect(html).toContain('alt="Produto Sintético"');
    expect(html).toContain('width="170"');
    expect(html).toContain('height="35.2381"');
  });

  it("sem marca, entrega o nome em texto", () => {
    const html = renderToStaticMarkup(<Assinatura nome="Outro Produto" endereco={null} />);
    expect(html).toContain("Outro Produto");
    expect(html).not.toContain("<img");
  });

  it("trocar nome e arquivo na configuração troca a marca sem alterar a tela", async () => {
    vi.resetModules();
    vi.doMock("../../../produto.json", () => ({
      default: {
        name: "Marca Alternativa",
        short_name: "Alternativa",
        tagline: "Frase sintética.",
        brand: { icon: null, wordmark: "./outra-marca.svg" },
      },
    }));
    try {
      const { lerProduto } = await import("@app/base/produto");
      const produto = lerProduto();
      const html = renderToStaticMarkup(
        <Assinatura nome={produto.nome} endereco={produto.marca.assinatura} />,
      );
      expect(html).toContain('src="/outra-marca.svg"');
      expect(html).toContain('alt="Marca Alternativa"');
    } finally {
      vi.doUnmock("../../../produto.json");
      vi.resetModules();
    }
  });
});
