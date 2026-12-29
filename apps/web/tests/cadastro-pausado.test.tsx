import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import Pagina from "../app/criar-conta/page.tsx";

afterEach(() => vi.unstubAllEnvs());

it("explica a pausa e oferece a entrada", async () => {
  vi.stubEnv("CADASTRO_PAUSADO", "sim");
  const html = renderToStaticMarkup(await Pagina());
  expect(html).toContain("Criação de contas pausada");
  expect(html).toContain('href="/entrar"');
  expect(html).not.toContain('name="senha"');
});
