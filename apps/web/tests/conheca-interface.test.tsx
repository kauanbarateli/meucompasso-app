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

const modulos = [
  "painel",
  "tarefas",
  "habitos",
  "projetos",
  "financas",
  "biblioteca",
  "agenda",
  "notas",
  "estudos",
  "avisos",
  "busca",
  "captura",
];
const aberto: Recursos = { ...vazio, entrada: "/entrar", cadastro: "/criar-conta" };
const fechado: Recursos = { ...aberto, cadastro: null };
const pacote = { href: "/app.dmg", versao: "1.0", tamanho: "10 MB", minimo: "macOS 13.3" };
const trecho = (pagina: string, marca: string) =>
  pagina.match(new RegExp(`<${marca}[\\s\\S]*?</${marca}>`))?.[0] ?? "";
const destinos = (parte: string) =>
  [...parte.matchAll(/<a[^>]*href="([^"]+)"/g)].map((achado) => achado[1]);

describe("conteúdo visível da página", () => {
  it("não mostra ações nem conteúdo de módulos ausentes", () => {
    const pagina = html([], vazio);
    expect(pagina).not.toMatch(/Criar conta|Baixar para Mac|Privacidade|Tarefas|Hábitos|Projetos/);
    expect(pagina).not.toContain("Frase de teste");
    expect(pagina).not.toContain("<picture");
    expect(pagina).not.toContain('href="#recursos"');
    expect(pagina).not.toContain('href="#mac"');
  });

  it("só descreve e ilustra os recursos presentes", () => {
    const pagina = html(["tarefas", "projetos", "financas"], aberto);
    expect(pagina).toContain("Frase de teste");
    expect(pagina).toContain("Tarefas com ou sem prazo");
    expect(pagina).toContain("Projetos em pastas");
    expect(pagina).not.toMatch(/Hábitos|Biblioteca|Demonstração com dados fictícios/);
    expect(trecho(pagina, "main")).toContain('href="/criar-conta"');
  });

  it("apresenta o Painel e as áreas do site sem anunciar integrações desligadas", () => {
    const pagina = html([...modulos, "assistente", "arquivos", "cofre", "conexoes"], fechado);
    expect(pagina).toContain("Demonstração com dados fictícios");
    for (const nome of [
      "Painel",
      "Tarefas",
      "Hábitos",
      "Projetos",
      "Agenda",
      "Finanças",
      "Estudos",
      "Biblioteca",
      "Notas",
      "Capturas",
      "Busca",
      "Avisos",
    ])
      expect(pagina).toContain(nome);
    expect(pagina).not.toMatch(
      /Google|enviar arquivos|e-mail|inteligência artificial|\bIA\b|Cofre/i,
    );
  });

  it("explica a privacidade e só oferece o documento que existe", () => {
    const pagina = html(modulos, { ...fechado, privacidade: "/privacidade" });
    expect(pagina).toContain("Não vendemos seus dados.");
    expect(pagina).toContain("Quem opera o serviço");
    expect(trecho(pagina, "main")).toContain('href="/privacidade"');
    expect(trecho(pagina, "footer")).toContain('href="/privacidade"');
    expect(html(modulos, vazio)).not.toContain("<footer");
  });
});

describe("composição e acesso", () => {
  it("identifica o produto no topo e na frase da abertura", () => {
    const pagina = html(modulos, aberto);
    expect(trecho(pagina, "header")).toContain("Produto de teste");
    expect(trecho(pagina, "section")).toContain("O Produto de teste reúne");
    expect(trecho(pagina, "h1")).toContain("<span>Comece o dia </span><span>pelo Painel.</span>");
  });

  it("mantém o exemplo de atraso, criação e reabertura na seção de Tarefas", () => {
    const pagina = html(modulos, aberto);
    expect(pagina).toContain("Anote uma tarefa");
    expect(pagina).toContain("Pagar o condomínio");
    expect(pagina).toContain("Reabra a tarefa na mesma lista.");
  });

  it("oferece Entrar e a ação principal junto das seções no topo", () => {
    expect(destinos(trecho(html(modulos, aberto), "header"))).toEqual([
      "#inicio",
      "#recursos",
      "#mac",
      "/entrar",
      "/criar-conta",
    ]);
  });

  it("repete Criar conta e Entrar na abertura e no acesso pelo navegador", () => {
    const pagina = html(modulos, aberto);
    for (const parte of [trecho(pagina, "section"), pagina.split('id="acesso"')[1] ?? ""]) {
      expect(destinos(parte).slice(0, 2)).toEqual(["/criar-conta", "/entrar"]);
      expect(parte).toContain('class="conheca-acao" href="/criar-conta"');
      expect(parte).toContain('class="conheca-segunda" href="/entrar"');
    }
  });

  it("fechado, o cadastro some e Entrar continua em todos os pontos de acesso", () => {
    const pagina = html(modulos, fechado);
    expect(destinos(trecho(pagina, "header"))).toContain("/entrar");
    expect(destinos(trecho(pagina, "main")).filter((href) => href === "/entrar")).toHaveLength(2);
    expect(trecho(pagina, "section")).toContain('class="conheca-acao" href="/entrar"');
    expect(pagina).not.toMatch(/criar-conta|Criar conta|conheca-segunda/);
  });
});

describe("aplicativo para Mac", () => {
  it.each([aberto, fechado])(
    "sem pacote e cadastro $cadastro, só oferece o navegador",
    (fontes) => {
      const pagina = html(modulos, fontes);
      expect(pagina).toContain("Use no navegador");
      expect(pagina).toContain("ainda não está disponível para baixar");
      expect(pagina).not.toMatch(/Baixar para Mac|Como instalar|\.dmg| download=/);
    },
  );

  it.each([aberto, fechado])(
    "com pacote e cadastro $cadastro, mostra limites e acesso alternativo",
    (fontes) => {
      const pagina = html(modulos, { ...fontes, download: pacote });
      expect(trecho(pagina, "header")).toContain('href="#mac">Baixar para Mac');
      expect(destinos(pagina).filter((href) => href === pacote.href)).toHaveLength(1);
      expect(pagina).toMatch(/href="\/app\.dmg"[^>]*download/);
      for (const valor of [
        pacote.versao,
        pacote.tamanho,
        pacote.minimo,
        "M1 ou posterior",
        "macOS 27",
        "assinatura local",
        "bloqueia",
        "Como instalar",
        "Aplicativos",
        "Use no navegador",
      ])
        expect(pagina).toContain(valor);
      expect(pagina.includes("Criar conta")).toBe(Boolean(fontes.cadastro));
    },
  );
});
