import { describe, expect, it } from "vitest";
import {
  type Bloco,
  compararDocumentos,
  compararTextos,
  documentoDoTexto,
  emUmaLinha,
  escreverDocumento,
  LIMITES_DO_DOCUMENTO,
  lerDocumento,
  linkPermitido,
  primeiraLinha,
  textoDoDocumento,
} from "../dominio.ts";

const paragrafo = (text: string): Bloco => ({ type: "paragraph", content: [{ text }] });
const lerCru = (valor: unknown) => lerDocumento(JSON.stringify(valor));
const com = (...blocks: unknown[]) => lerCru({ version: 1, blocks });

describe("documento da nota", () => {
  it("aceita cada formatação permitida", () => {
    const blocos: Bloco[] = [
      { type: "heading", level: 1, content: [{ text: "Título" }] },
      { type: "heading", level: 2, content: [{ text: "Subtítulo", italic: true }] },
      {
        type: "paragraph",
        content: [{ text: "negrito", bold: true }, { text: "\noutra linha" }],
      },
      { type: "quote", content: [{ text: "citação", link: "https://exemplo.test/a?b=1" }] },
      { type: "code", text: "<script>fica como texto</script>" },
      { type: "bullet_list", items: [[{ text: "um" }], []] },
      { type: "ordered_list", items: [[{ text: "e-mail", link: "mailto:ana@exemplo.test" }]] },
      { type: "paragraph", content: [] },
    ];

    expect(lerDocumento(escreverDocumento(blocos))).toEqual({
      documento: { version: 1, blocks: blocos },
    });
  });

  it.each([
    ["não é JSON", "<p>oi</p>"],
    ["versão desconhecida", JSON.stringify({ version: 2, blocks: [] })],
    ["chave fora da lista", JSON.stringify({ version: 1, blocks: [], html: "<b>" })],
    ["nulo", "null"],
  ])("recusa: %s", (_caso, conteudo) => {
    expect(lerDocumento(conteudo)).toEqual({ motivo: "invalido" });
  });

  it.each([
    ["bloco desconhecido", { type: "image", src: "x" }],
    ["HTML cru", { type: "html", text: "<img onerror=alert(1)>" }],
    ["atributo a mais", { type: "paragraph", content: [], onclick: "alert(1)" }],
    ["marca desconhecida", { type: "paragraph", content: [{ text: "a", style: "x" }] }],
    ["marca falsa", { type: "paragraph", content: [{ text: "a", bold: "sim" }] }],
    ["trecho vazio", { type: "paragraph", content: [{ text: "" }] }],
    ["título de nível 3", { type: "heading", level: 3, content: [] }],
    ["lista sem itens", { type: "bullet_list", items: [] }],
    ["lista dentro de lista", { type: "bullet_list", items: [[{ type: "bullet_list" }]] }],
    ["controle no texto", { type: "code", text: "a\u0000b" }],
    ["par substituto solto", { type: "code", text: "a\ud800b" }],
  ])("recusa o documento inteiro: %s", (_caso, bloco) => {
    expect(com(paragrafo("antes"), bloco)).toEqual({ motivo: "invalido" });
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "file:///etc/passwd",
    "//exemplo.test",
    "/interno",
    "https://",
    "https://exemplo.test/a b",
    "java\nscript:alert(1)",
    " https://exemplo.test",
  ])("não aceita o link %j", (link) => {
    expect(linkPermitido(link)).toBe(false);
    expect(com({ type: "paragraph", content: [{ text: "a", link }] })).toEqual({
      motivo: "invalido",
    });
  });

  it("conta blocos, itens e trechos, e para no primeiro além do limite", () => {
    const metade = LIMITES_DO_DOCUMENTO.elementos / 2;
    const noLimite = Array.from({ length: metade }, () => paragrafo("a"));

    expect(lerDocumento(escreverDocumento(noLimite))).toHaveProperty("documento");
    expect(lerDocumento(escreverDocumento([...noLimite, paragrafo("a")]))).toEqual({
      motivo: "grande",
    });
  });

  it("mede em bytes, antes de interpretar", () => {
    const vazio = escreverDocumento([{ type: "code", text: "" }]);
    const cabe = "á".repeat((LIMITES_DO_DOCUMENTO.bytes - vazio.length) / 2);

    expect(lerDocumento(escreverDocumento([{ type: "code", text: cabe }]))).toHaveProperty(
      "documento",
    );
    expect(lerDocumento(escreverDocumento([{ type: "code", text: `${cabe}á` }]))).toEqual({
      motivo: "grande",
    });
    expect(lerDocumento("[".repeat(LIMITES_DO_DOCUMENTO.bytes + 1))).toEqual({ motivo: "grande" });
  });

  it("aninhamento hostil dentro do limite é recusado sem estourar a pilha", () => {
    const fundo = 100_000;
    expect(lerDocumento("[".repeat(fundo) + "]".repeat(fundo))).toEqual({ motivo: "invalido" });
  });

  it("vira texto corrido, e a lista mostra a primeira linha escrita", () => {
    const lido = lerDocumento(
      escreverDocumento([
        paragrafo("  "),
        { type: "bullet_list", items: [[{ text: "primeiro " }, { text: "item" }]] },
        paragrafo("fim"),
      ]),
    );
    if (!("documento" in lido)) throw new Error("Documento recusado.");

    expect(textoDoDocumento(lido.documento)).toBe("  \nprimeiro item\nfim");
    expect(primeiraLinha(lido.documento)).toBe("primeiro item");
  });

  it("texto corrido vira parágrafos, sem perder as quebras de dentro deles", () => {
    expect(documentoDoTexto("um\ndois\r\n\r\n \ntrês")).toBe(
      escreverDocumento([paragrafo("um\ndois"), paragrafo("três")]),
    );
    // O maior texto de uma captura, no pior formato, cabe na nota.
    expect(lerDocumento(documentoDoTexto("a\n\n".repeat(3_333)))).toHaveProperty("documento");
  });
});

describe("colar", () => {
  it("retorno de carro sozinho também quebra a linha", () => {
    expect(documentoDoTexto("um\rdois")).toBe(documentoDoTexto("um\ndois"));
  });

  it("no título, tabulação e quebra viram um espaço", () => {
    expect(emUmaLinha("Ata\t\r\nde março")).toBe("Ata de março");
  });
});

describe("duas versões lado a lado", () => {
  const doc = (...textos: string[]): Parameters<typeof compararDocumentos>[0] => ({
    version: 1,
    blocks: textos.map(paragrafo),
  });
  const marcados = (pedacos: { texto: string; diferente: boolean }[]) =>
    pedacos.filter((p) => p.diferente).map((p) => p.texto);

  it("marca só a palavra que mudou, dos dois lados", () => {
    const [a, b] = compararTextos("Reunião na terça, sala 2.", "Reunião na quinta, sala 2.");

    expect([marcados(a), marcados(b)]).toEqual([["terça"], ["quinta"]]);
    expect(a.map((p) => p.texto).join("")).toBe("Reunião na terça, sala 2.");
    expect(b.map((p) => p.texto).join("")).toBe("Reunião na quinta, sala 2.");
  });

  it("bloco que só um lado tem é marcado, e os iguais não", () => {
    const [a, b] = compararDocumentos(doc("um", "dois", "três"), doc("um", "três", "quatro"));

    expect(a.map((l) => l.marca)).toEqual(["igual", "so_aqui", "igual"]);
    expect(b.map((l) => l.marca)).toEqual(["igual", "igual", "so_aqui"]);
  });

  it("o bloco trocado no mesmo lugar forma par, com as palavras marcadas", () => {
    const [a, b] = compararDocumentos(doc("um", "comprar pão"), doc("um", "comprar leite"));

    expect([a[1]?.marca, b[1]?.marca]).toEqual(["mudou", "mudou"]);
    expect(marcados(a[1]?.pedacos ?? [])).toEqual(["pão"]);
    expect(marcados(b[1]?.pedacos ?? [])).toEqual(["leite"]);
  });

  it("textos muito diferentes e longos não travam, e nada some", () => {
    const longo = (palavra: string) => Array.from({ length: 4_000 }, (_, i) => `${palavra}${i}`);
    const [a, b] = compararTextos(longo("a").join(" "), longo("b").join(" "));

    expect(a.map((p) => p.texto).join("")).toBe(longo("a").join(" "));
    expect(b.map((p) => p.texto).join("")).toBe(longo("b").join(" "));
  });
});
