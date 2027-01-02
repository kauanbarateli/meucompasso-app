import { describe, expect, it } from "vitest";
import { prepararConteudo } from "../telas/conheca/conteudo.ts";

describe("conteúdo da página pública", () => {
  const vazio = {
    entrada: null,
    cadastro: null,
    privacidade: null,
    termos: null,
    suporte: null,
    situacao: null,
    download: null,
  };
  it("omite tarefas e frase quando os módulos não estão registrados", () => {
    const pagina = prepararConteudo([], vazio);
    expect(pagina.tarefas).toBe(false);
    expect(pagina.frase).toBe(false);
    expect(pagina.descricao).not.toMatch(/tarefas|projetos|dinheiro/i);
  });
  it("só mostra a frase com projetos e finanças juntos", () => {
    expect(prepararConteudo(["projetos"], vazio).frase).toBe(false);
    expect(prepararConteudo(["financas"], vazio).frase).toBe(false);
    expect(prepararConteudo(["projetos", "financas"], vazio).frase).toBe(true);
    expect(prepararConteudo(["tarefas"], vazio).tarefas).toBe(true);
  });
  it("usa os recursos disponíveis e não inventa links ausentes", () => {
    expect(prepararConteudo([], vazio).acoes).toEqual([]);
    expect(prepararConteudo([], vazio).links).toEqual([]);
    expect(prepararConteudo([], vazio).download).toBeNull();
    const disponiveis = {
      entrada: "/entrar",
      cadastro: "/cadastro",
      privacidade: "/privacidade",
      termos: "/termos",
      suporte: "/suporte",
      situacao: "/situacao",
      download: { href: "/app.dmg", versao: "1.0", tamanho: "10 MB", minimo: "macOS 13.3" },
    };
    const pagina = prepararConteudo([], disponiveis);
    expect(pagina.acoes).toEqual([
      { texto: "Entrar", href: "/entrar" },
      { texto: "Criar conta", href: "/cadastro" },
    ]);
    expect(pagina.links.map((link) => link.texto)).toEqual([
      "Privacidade",
      "Termos",
      "Suporte",
      "Situação do serviço",
    ]);
    expect(pagina.download).toMatchObject({
      versao: "1.0",
      tamanho: "10 MB",
      minimo: "macOS 13.3",
    });
  });

  it("não oferece pacote sem destino ou sem os dados necessários", () => {
    const pacote = { href: "/app.dmg", versao: "1.0", tamanho: "10 MB", minimo: "macOS 13.3" };
    for (const campo of Object.keys(pacote)) {
      const download = { ...pacote, [campo]: " " };
      expect(prepararConteudo([], { ...vazio, download }).download).toBeNull();
    }
  });
});
