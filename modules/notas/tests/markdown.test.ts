/** A nota como arquivo: ida e volta sem diferença, e o que o editor não tem não é regravado. */
import { describe, expect, it } from "vitest";
import { type Bloco, type Documento, escreverDocumento, type Trecho } from "../dominio.ts";
import { paraOEditor, paraOGuardado } from "../lib/esquema.ts";
import {
  campoDoCabecalho,
  comCampos,
  documentoDoMarkdown,
  escreverArquivo,
  lerArquivo,
  markdownDoDocumento,
} from "../markdown.ts";

const documento = (...blocks: Bloco[]): Documento => ({ version: 1, blocks });
const t = (text: string, marcas: Omit<Trecho, "text"> = {}): Trecho => ({ text, ...marcas });
const p = (...content: Trecho[]): Bloco => ({ type: "paragraph", content });
const vazio: Bloco = { type: "paragraph", content: [] };
const lista = (...items: Trecho[][]): Bloco => ({ type: "bullet_list", items });
const numerada = (...items: Trecho[][]): Bloco => ({ type: "ordered_list", items });
const site = "https://exemplo.test/pagina";

function idaEVolta(original: Documento) {
  const corpo = markdownDoDocumento(original);
  expect(corpo).not.toBeNull();
  expect(documentoDoMarkdown(corpo as string)).toEqual(original);
  return corpo as string;
}

describe("o que o editor tem", () => {
  it("escreve um markdown que se lê em qualquer editor", () => {
    const corpo = idaEVolta(
      documento(
        { type: "heading", level: 1, content: [t("Compras")] },
        { type: "heading", level: 2, content: [t("Feira")] },
        p(t("Levar "), t("sacola", { bold: true }), t(" e "), t("troco", { italic: true }), t(".")),
        { type: "quote", content: [t("Antes das dez.\nDepois fecha.")] },
        lista([t("pão")], [t("ver o preço", { link: site })]),
        numerada([t("primeiro")], [t("segundo\ncom continuação")]),
        { type: "code", text: "const a = 1;\n\n  b();" },
      ),
    );
    expect(corpo).toBe(
      [
        "# Compras",
        "",
        "## Feira",
        "",
        "Levar **sacola** e *troco*.",
        "",
        "> Antes das dez.",
        "> Depois fecha.",
        "",
        "- pão",
        `- [ver o preço](${site})`,
        "",
        "1. primeiro",
        "2. segundo",
        "   com continuação",
        "",
        "```",
        "const a = 1;",
        "",
        "  b();",
        "```",
        "",
      ].join("\n"),
    );
  });

  it("deixa como a pessoa escreveu o que não muda de sentido", () => {
    const texto = "nome_do_arquivo custa R$ 10 (2 = 2), 50% de a < b & c ~ d #tag";
    expect(idaEVolta(documento(p(t(texto))))).toBe(`${texto}\n`);
  });

  it.each([
    ["nada", documento()],
    ["um parágrafo vazio", documento(vazio)],
    [
      "parágrafos vazios no começo, no meio e no fim",
      documento(vazio, p(t("a")), vazio, vazio, p(t("b")), vazio),
    ],
    ["só parágrafos vazios", documento(vazio, vazio, vazio)],
    [
      "título, citação, item e código vazios",
      documento(
        { type: "heading", level: 1, content: [] },
        { type: "quote", content: [] },
        lista([], [t("a")], []),
        numerada([]),
        { type: "code", text: "" },
      ),
    ],
    [
      "linhas vazias dentro do bloco",
      documento(
        p(t("\na\n\n\nb\n")),
        { type: "quote", content: [t("a\n\nb")] },
        lista([t("\n")], [t("a\n\nb")]),
        { type: "heading", level: 2, content: [t("a\nb\n")] },
      ),
    ],
    [
      "listas e citações vizinhas",
      documento(
        lista([t("a")]),
        lista([t("b")]),
        vazio,
        lista([t("c")]),
        numerada([t("d")]),
        numerada([t("e")]),
        { type: "quote", content: [t("f")] },
        { type: "quote", content: [t("g")] },
      ),
    ],
    [
      "espaços nas pontas",
      documento(
        p(t("   recuado   ")),
        p(t("\tcom tab\n  e dois  ")),
        { type: "heading", level: 1, content: [t("  título  ")] },
        lista([t("  item  ")]),
        { type: "quote", content: [t("  citado")] },
        p(t("   ")),
      ),
    ],
    [
      "o que parece markdown",
      documento(
        p(t("# não é título\n- não é lista\n+ nem isto\n1. nem numerada\n2) nem esta")),
        p(t("> não é citação\n---\n===\n***\n___\n* * *\n|---|\n:--\n```\n~~~")),
        p(t("**não** _é_ `código` [link](x) ![imagem](y) [[nota]] [^1] <div> </p> <!-- c -->")),
        p(t("==não== ~~nem~~ %%oculto%% $x$ $$ &amp; &#32; \\ fim\\")),
        p(t("[x]: https://exemplo.test")),
        p(t("- [ ] sem caixa")),
        { type: "heading", level: 1, content: [t("C #")] },
        { type: "heading", level: 2, content: [t("#")] },
        lista([t("# a")], [t("> b")], [t("- c")], [t("[ ] d")], [t("1. e")]),
        { type: "quote", content: [t("[!nota] não é aviso\n- nem lista")] },
      ),
    ],
    [
      "marcas difíceis",
      documento(
        p(t("com espaço ", { bold: true }), t("fim")),
        p(t(" começo", { italic: true })),
        p(t("meio"), t("da", { bold: true }), t("palavra")),
        p(t("a", { bold: true }), t("b", { bold: true, italic: true }), t("c", { italic: true })),
        p(t("tudo", { bold: true, italic: true })),
        p(t("a.", { bold: true }), t("b")),
        p(t("*", { italic: true }), t("**", { bold: true })),
        p(t("duas\nlinhas", { bold: true })),
        p(t("!"), t("não é imagem", { link: site })),
        p(
          t("um ", { link: site }),
          t("dois", { link: site, bold: true }),
          t(" três", { italic: true }),
        ),
        p(t("com parênteses", { link: "https://exemplo.test/a_(b)?c=1&amp;d=<e>" })),
        p(t("correio", { link: "mailto:pessoa@exemplo.test" })),
        lista([t("a ", { bold: true })], [t(" x", { italic: true })]),
        { type: "quote", content: [t(" x", { italic: true })] },
        { type: "heading", level: 1, content: [t("forte ", { bold: true })] },
      ),
    ],
    [
      "link que começa como aviso",
      documento(
        { type: "quote", content: [t("!", { link: site })] },
        { type: "quote", content: [t("!nota", { link: site }), t(" e mais")] },
      ),
    ],
    ["cercas dentro do código", documento({ type: "code", text: "```\na\n````\n" })],
    ["quebras no fim do código", documento({ type: "code", text: "a\n\n" })],
  ])("vai e volta: %s", (_nome, original) => {
    idaEVolta(original);
  });

  it("vai e volta com documentos sorteados, do jeito que o editor os guarda", () => {
    let semente = 85;
    const sorte = (ate: number) => {
      semente = (semente * 48_271) % 2_147_483_647;
      return semente % ate;
    };
    const pedacos = [
      ..."aaaé 1.)-+*_`~=$%[]()<>#!&;|:\\\"'\t\n\n😀",
      "<br>",
      "**",
      "```",
      "&#32;",
      "https://a.b/c_d",
    ];
    const texto = () =>
      Array.from({ length: 1 + sorte(12) }, () => pedacos[sorte(pedacos.length)]).join("");
    const trecho = (): Trecho => ({
      text: texto(),
      ...(sorte(4) === 0 ? { bold: true as const } : {}),
      ...(sorte(4) === 0 ? { italic: true as const } : {}),
      ...(sorte(8) === 0 ? { link: site } : {}),
    });
    const linha = () => Array.from({ length: sorte(4) }, trecho);
    const bloco = (): Bloco => {
      const tipo = sorte(6);
      if (tipo === 0) return { type: "heading", level: sorte(2) ? 1 : 2, content: linha() };
      if (tipo === 1) return { type: "quote", content: linha() };
      if (tipo === 2) return { type: "code", text: sorte(3) ? texto() : "" };
      if (tipo === 3) return lista(...Array.from({ length: 1 + sorte(3) }, linha));
      if (tipo === 4) return numerada(...Array.from({ length: 1 + sorte(3) }, linha));
      return p(...linha());
    };
    const falhas: string[] = [];
    for (let n = 0; n < 4000 && falhas.length < 5; n++) {
      // Passa pelo esquema do editor, que junta os trechos iguais como na tela.
      const original = paraOGuardado(
        paraOEditor(documento(...Array.from({ length: 1 + sorte(5) }, bloco))),
      );
      const corpo = markdownDoDocumento(original);
      const volta = corpo === null ? null : documentoDoMarkdown(corpo);
      if (escreverDocumento(volta?.blocks ?? []) !== escreverDocumento(original.blocks))
        falhas.push(`${JSON.stringify(original.blocks)} → ${JSON.stringify(corpo)}`);
    }
    expect(falhas).toEqual([]);
  });
});

describe("o markdown escrito fora", () => {
  it.each([
    [
      "marcadores e sinais de outro jeito",
      "* a\n* __b__ _c_\n",
      [lista([t("a")], [t("b", { bold: true }), t(" "), t("c", { italic: true })])],
    ],
    [
      "título sublinhado",
      "Um\n===\nDois\n---\n",
      [
        { type: "heading", level: 1, content: [t("Um")] },
        { type: "heading", level: 2, content: [t("Dois")] },
      ],
    ],
    [
      "quebras de linha simples",
      "linha um\nlinha dois\\\nlinha três<br>quatro\n",
      [
        p(t("linha um\nlinha dois\nlinha três\nquatro")),
      ],
    ],
    [
      "endereço entre sinais de menor e maior",
      "<https://exemplo.test/a>\n",
      [
        p(t("https://exemplo.test/a", { link: "https://exemplo.test/a" })),
      ],
    ],
    [
      "etiquetas de forte e ênfase",
      "<b>a</b> <i>b</i> &amp; c\n",
      [
        p(t("a", { bold: true }), t(" "), t("b", { italic: true }), t(" & c")),
      ],
    ],
    [
      "lista frouxa e bloco sem linha em branco",
      "# T\ntexto\n- a\n\n- b\n",
      [
        { type: "heading", level: 1, content: [t("T")] },
        p(t("texto")),
        lista([t("a")], [t("b")]),
      ],
    ],
    ["sinais soltos", "2 * 3 [um] R$10 e R$20 a == b\n", [p(t("2 * 3 [um] R$10 e R$20 a == b"))]],
  ] as [string, string, Bloco[]][])("lê %s", (_nome, corpo, blocos) => {
    expect(documentoDoMarkdown(corpo)).toEqual(documento(...blocos));
  });

  it.each([
    ["tabela", "a | b\n--|--\n1 | 2\n"],
    ["tabela com barras nas pontas", "| a |\n| --- |\n| 1 |\n"],
    ["imagem", "![foto](foto.png)\n"],
    ["arquivo embutido", "![[foto.png]]\n"],
    ["caixa de marcar", "- [ ] fazer\n"],
    ["caixa marcada", "* [x] feito\n"],
    ["lista dentro de lista", "- a\n  - b\n"],
    ["numerada dentro de numerada", "1. a\n   1. b\n"],
    ["dois parágrafos num item", "- a\n\n  b\n"],
    ["bloco dentro de item", "- > a\n"],
    ["título de nível 3", "### a\n"],
    ["código com linguagem", "```js\na\n```\n"],
    ["código sem fechamento", "```\na\n"],
    ["código no meio da linha", "use `npm`\n"],
    ["código recuado", "    a\n"],
    ["ligação entre notas", "ver [[Outra]]\n"],
    ["aviso", "> [!note]\n> texto\n"],
    ["citação com dois parágrafos", "> a\n>\n> b\n"],
    ["citação dentro de citação", "> > a\n"],
    ["lista em citação", "> - a\n"],
    ["nota de rodapé", "a[^1]\n"],
    ["régua", "a\n\n---\n"],
    ["HTML", "<div>a</div>\n"],
    ["comentário HTML", "<!-- a -->\n"],
    ["etiqueta sem par", "<strong>a\n"],
    ["riscado", "~~a~~\n"],
    ["destaque", "==a==\n"],
    ["fórmula", "$x+1$\n"],
    ["fórmula em bloco", "$$\nx\n$$\n"],
    ["comentário do Obsidian", "%%a%%\n"],
    ["link de referência", "[a][b]\n"],
    ["definição de link", "[a]: https://exemplo.test\n"],
    ["link com título", '[a](https://exemplo.test "t")\n'],
    ["link para arquivo", "[a](outra.md)\n"],
    ["link sem texto", "[](https://exemplo.test)\n"],
    ["numerada que começa em 3", "3. a\n"],
    ["entidade que não se conhece", "a&nbsp;b\n"],
    ["caractere de controle", "a\u0000b\n"],
  ])("não interpreta %s", (_nome, corpo) => {
    expect(documentoDoMarkdown(corpo)).toBeNull();
  });

  it("não vira documento o que passa do limite dele", () => {
    expect(documentoDoMarkdown("- a\n".repeat(6000))).toBeNull();
  });
});

describe("cabeçalho", () => {
  const texto = [
    "---",
    "tags:",
    "  - casa",
    "aliases: [lista]",
    "id: 00000000-0000-7000-8000-000000000001",
    "# um comentário",
    "cor: 'azul'",
    "---",
    "",
    "corpo",
    "",
  ].join("\n");

  it("lê os campos e devolve o arquivo como veio", () => {
    const arquivo = lerArquivo(texto);
    expect(campoDoCabecalho(arquivo, "id")).toBe("00000000-0000-7000-8000-000000000001");
    expect(campoDoCabecalho(arquivo, "criada")).toBeNull();
    expect(arquivo.corpo).toBe("corpo\n");
    expect(escreverArquivo(arquivo)).toBe(texto);
  });

  it("troca só os campos do MindSail e mantém os outros", () => {
    const novo = comCampos(lerArquivo(texto), {
      criada: "2027-01-01T12:00:00.000Z",
      arquivada: "false",
      titulo: null,
    });
    expect(escreverArquivo(novo)).toBe(
      texto.replace(
        "cor: 'azul'",
        "cor: 'azul'\ncriada: 2027-01-01T12:00:00.000Z\narquivada: false",
      ),
    );
  });

  it("guarda a marca de ordem e as quebras do Windows", () => {
    const deFora = `\uFEFF${texto.replaceAll("\n", "\r\n")}`;
    const arquivo = lerArquivo(deFora);
    expect(arquivo.corpo).toBe("corpo\n");
    expect(escreverArquivo(arquivo)).toBe(deFora);
  });

  it("não toma por cabeçalho duas réguas com texto no meio", () => {
    const arquivo = lerArquivo("---\num texto qualquer\n---\n");
    expect(arquivo.cabecalho).toBeNull();
    expect(documentoDoMarkdown(arquivo.corpo)).toBeNull();
  });

  it("não confunde o começo do corpo com o cabeçalho", () => {
    for (const blocks of [[vazio, p(t("a"))], [vazio], [p(t("---"))], []]) {
      const corpo = markdownDoDocumento(documento(...blocks)) as string;
      const lido = lerArquivo(
        escreverArquivo({ cabecalho: ["id: x"], corpo, bom: false, crlf: false }),
      );
      expect(documentoDoMarkdown(lido.corpo)).toEqual(documento(...blocks));
    }
  });
});
