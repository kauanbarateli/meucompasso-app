import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Apresentacao } from "../telas/conheca/apresentacao.tsx";
import { prepararConteudo, type Recursos } from "../telas/conheca/conteudo.ts";

const vazio: Recursos = {
  entrada: null,
  cadastro: null,
  privacidade: null,
  termos: null,
  suporte: null,
  situacao: null,
  download: null,
};
const html = (modulos: string[], recursos: Recursos) =>
  renderToStaticMarkup(
    <Apresentacao
      nome="Produto de teste"
      frase="Frase de teste"
      conteudo={prepararConteudo(modulos, recursos)}
    />,
  );

describe("conteúdo visível da página", () => {
  it("não mostra ações nem conteúdo de módulos ausentes", () => {
    const pagina = html([], vazio);
    expect(pagina).not.toContain("Criar conta");
    expect(pagina).not.toContain("Baixar para Mac");
    expect(pagina).not.toContain("Privacidade");
    expect(pagina).not.toContain("O que atrasou não some.");
    expect(pagina).not.toContain("Frase de teste");
  });
  it("mostra os recursos disponíveis e a ação principal na apresentação", () => {
    const recursos = {
      entrada: "/entrar",
      cadastro: "/cadastro",
      privacidade: "/privacidade",
      termos: "/termos",
      suporte: "/suporte",
      situacao: "/situacao",
      download: { href: "/app.dmg", versao: "1.0", tamanho: "10 MB", minimo: "macOS 13.3" },
    };
    const pagina = html(["tarefas", "projetos", "financas"], recursos);
    expect(pagina).toContain("Frase de teste");
    expect(pagina).toContain("O que atrasou não some.");
    expect(pagina).toContain("Privacidade");
    expect(pagina).toContain("macOS 13.3");
    expect(pagina.match(/<main[\s\S]*?<\/main>/)?.[0]).toContain('href="/cadastro"');
  });
});

describe("composição", () => {
  const completos: Recursos = { ...vazio, entrada: "/entrar", cadastro: "/cadastro" };
  const trecho = (pagina: string, marca: string) =>
    pagina.match(new RegExp(`<${marca}[\\s\\S]*?</${marca}>`))?.[0] ?? "";

  it("deixa o nome só no cabeçalho quando há o que mostrar", () => {
    const pagina = html(["tarefas"], completos);
    expect(trecho(pagina, "header")).toContain("Produto de teste");
    expect(trecho(pagina, "main")).not.toContain("Produto de teste");
  });
  it("repete a ação principal no fecho", () => {
    const fecho = html(["tarefas"], completos).split("conheca-acesso")[1] ?? "";
    expect(fecho).toContain('href="/cadastro"');
  });
  it("não desenha rodapé sem destino nenhum", () => {
    expect(html(["tarefas"], vazio)).not.toContain("<footer");
  });
});

describe("ajustes da composição", () => {
  const completos: Recursos = { ...vazio, entrada: "/entrar" };
  const secoes = (pagina: string) => pagina.match(/<section[\s\S]*?<\/section>/g) ?? [];
  const aviso = "O aplicativo é para computador. Abra este endereço no seu para começar.";

  it("diz no celular, já na abertura, que o aplicativo é para computador, e não repete", () => {
    const pagina = html(["tarefas"], completos);
    expect(secoes(pagina)[0]).toContain(aviso);
    expect(pagina.split(aviso)).toHaveLength(2);
  });
  it("quebra o título em duas linhas pelo sentido", () => {
    expect(html(["tarefas"], completos)).toContain(
      "<span>Comece o dia </span><span>sabendo o que falta.</span>",
    );
  });
  it("mostra a ordem de concluir e reabrir, com legenda e seta", () => {
    const reabrir = secoes(html(["tarefas"], completos)).find((s) => s.includes("Concluiu")) ?? "";
    expect(reabrir).toMatch(
      /<figcaption>Concluída<\/figcaption>[\s\S]*<svg[\s\S]*<figcaption>Reaberta<\/figcaption>/,
    );
  });
});

describe("com o cadastro aberto", () => {
  const aberto: Recursos = { ...vazio, entrada: "/entrar", cadastro: "/criar-conta" };
  const fechado: Recursos = { ...aberto, cadastro: null };
  const destinos = (trecho: string) =>
    [...trecho.matchAll(/<a[^>]*href="([^"]+)"/g)].map((achado) => achado[1]);
  const parte = (pagina: string, padrao: RegExp) => pagina.match(padrao)?.[0] ?? "";
  const cabecalho = (pagina: string) => parte(pagina, /<header[\s\S]*?<\/header>/);
  const abertura = (pagina: string) => parte(pagina, /<section[\s\S]*?<\/section>/);
  const fecho = (pagina: string) => pagina.split("conheca-acesso")[1] ?? "";

  it("Entrar fica no cabeçalho, sozinho", () => {
    expect(destinos(cabecalho(html(["tarefas"], aberto)))).toEqual(["/entrar"]);
  });

  it("Criar conta é a ação principal e Entrar a segunda, na abertura e no fecho", () => {
    const pagina = html(["tarefas"], aberto);

    for (const trecho of [abertura(pagina), fecho(pagina)]) {
      expect(destinos(trecho).slice(0, 2)).toEqual(["/criar-conta", "/entrar"]);
      expect(trecho).toMatch(/class="conheca-acao" href="\/criar-conta"/);
      expect(trecho).toMatch(/class="conheca-segunda" href="\/entrar"/);
    }
  });

  it("fechado, tudo como era: um botão de Entrar, sem segunda ação", () => {
    const pagina = html(["tarefas"], fechado);

    expect(destinos(cabecalho(pagina))).toEqual(["/entrar"]);
    expect(abertura(pagina)).toMatch(/class="conheca-acao" href="\/entrar"/);
    expect(pagina).not.toContain("conheca-segunda");
    expect(pagina).not.toContain("conheca-acoes");
  });
});
