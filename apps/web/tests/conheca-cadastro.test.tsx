/** A página pública pergunta a cada pedido se o cadastro está aberto, pela função de todos. */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { PaginaPublica } from "../telas/conheca/pagina-publica.tsx";

// Fora de casa só abre com texto revisado: aqui os de hoje aparecem como revisados.
vi.mock("../legal/textos.ts", async (original) => {
  const real = await original<typeof import("../legal/textos.ts")>();
  const revisados = Object.fromEntries(
    Object.entries(real.TEXTOS).map(([documento, versoes]) => [
      documento,
      versoes.map((versao) => ({ ...versao, rascunho: false, pendenciasDePublicacao: [] })),
    ]),
  );
  return { ...real, TEXTOS: revisados };
});

afterEach(() => vi.unstubAllEnvs());

const pagina = (origem: string, interruptor?: string, cabecalho = "x-forwarded-for") => {
  vi.stubEnv("APP_ORIGEM", origem);
  vi.stubEnv("CADASTRO_ABERTO", interruptor);
  vi.stubEnv("CABECALHO_DE_REDE", cabecalho);
  // Fora de casa, o cadastro só abre com quem responde pelos dados (LG-03).
  vi.stubEnv("RESPONSAVEL_PELOS_DADOS", "Organização de Teste");
  vi.stubEnv("CONTATO_PARA_DADOS", "dados@exemplo.test");
  return renderToStaticMarkup(<PaginaPublica />);
};

it("oferece Criar conta só com o cadastro aberto", () => {
  expect(pagina("http://localhost:3000")).toContain('href="/criar-conta"');
  expect(pagina("https://exemplo.invalid", "sim")).toContain('href="/criar-conta"');
  expect(pagina("https://exemplo.invalid")).not.toContain("criar-conta");
  expect(pagina("http://localhost:3000", "nao")).not.toContain("criar-conta");
});

it("não oferece Criar conta fora de casa sem cabeçalho de rede, mesmo com cadastro aberto", () => {
  expect(pagina("https://exemplo.invalid", "sim", "")).not.toContain("criar-conta");
});
