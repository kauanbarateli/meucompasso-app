import { expect, it } from "vitest";
import { prepararMensagemDoGmail } from "../lib/leitura-do-gmail.ts";

it("converte conteúdo hostil em texto e oferece só destinos HTTPS explícitos", () => {
  const hostil = `<script>alert(1)</script><img src="https://rastreador.invalid/p" onerror="alert(1)"><div style="background:url(https://rastreador.invalid/css)">Texto</div><svg onload="alert(1)"></svg><a href="javascript:alert(1)">ruim</a><a href="data:text/html,teste">outro</a><base href="https://rastreador.invalid"><meta http-equiv="refresh" content="0;url=https://rastreador.invalid"><form action="https://rastreador.invalid"><input></form>`;
  const resultado = prepararMensagemDoGmail("", hostil);
  expect(resultado.documento).toContain("default-src 'none'");
  expect(resultado.documento).not.toContain("<script>");
  expect(resultado.documento).not.toContain("<img");
  expect(resultado.documento).not.toContain("<svg");
  expect(resultado.documento).not.toContain("<form");
  expect(resultado.documento).not.toContain("<base");
  expect(resultado.documento).not.toContain('<meta http-equiv="refresh"');
  expect(resultado.links.every((url) => url.startsWith("https://"))).toBe(true);
  expect(resultado.links).not.toContain("javascript:alert(1)");
});

it("escapa também o texto simples e não transforma endereços com credenciais em links", () => {
  const resultado = prepararMensagemDoGmail(
    '<img src=x onerror="alert(1)"> https://nome:senha@example.invalid/ https://exemplo.invalid/x',
    null,
  );
  expect(resultado.documento).toContain("&lt;img");
  expect(resultado.links).toEqual(["https://exemplo.invalid/x"]);
});
