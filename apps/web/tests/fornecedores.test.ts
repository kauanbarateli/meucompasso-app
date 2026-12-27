/**
 * Quem recebe dado está numa lista só. Conector novo ou endereço externo liberado na política
 * de segurança de conteúdo sem fornecedor declarado derruba a suíte.
 */
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FORNECEDORES, foraDaLista, semFornecedor } from "../servidor/fornecedores.ts";
import { INVENTARIO } from "../servidor/inventario.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));

const pasta = `${RAIZ}packages/conectores`;
const conectores = existsSync(pasta)
  ? readdirSync(pasta, { withFileTypes: true })
      .filter((item) => item.isDirectory() && !["node_modules", "tests"].includes(item.name))
      .map((item) => item.name)
  : [];

/** Os arquivos do que roda que falam em política de conteúdo. */
const comPolitica = globSync("{apps,modules,packages}/**/*.{ts,tsx,js,mjs,json}", {
  cwd: RAIZ,
  exclude: [
    "**/node_modules/**",
    "**/.next/**",
    "**/.next-uso*/**",
    "**/dist/**",
    "**/tests/**",
    "**/e2e*/**",
  ],
})
  .map((arquivo) => readFileSync(`${RAIZ}${arquivo}`, "utf8"))
  .filter((texto) => /content-security-policy/i.test(texto));

describe("fornecedores", () => {
  it("todo conector e todo endereço externo liberado tem um fornecedor", () => {
    // Sem isto, a busca poderia não achar nada e passar à toa.
    expect(comPolitica.length).toBeGreaterThan(0);
    expect(semFornecedor({ conectores, textos: comPolitica }, FORNECEDORES)).toEqual([]);
  });

  it("acusa o conector e o endereço que ninguém declarou", () => {
    const textos = [
      "content-security-policy: default-src 'self'; connect-src https://api.exemplo.test https://*.outro.test",
    ];
    expect(semFornecedor({ conectores: ["agenda"], textos }, FORNECEDORES)).toEqual([
      "conector agenda",
      "endereço api.exemplo.test",
      "endereço *.outro.test",
    ]);
  });

  it.each([
    ["com curinga e sem esquema", "connect-src *.exemplo.test", "*.exemplo.test"],
    ["sem esquema", "script-src 'self' cdn.exemplo.test", "cdn.exemplo.test"],
    ["com porta", "connect-src api.exemplo.test:8443", "api.exemplo.test"],
    ["com porta qualquer e caminho", "img-src img.exemplo.test:*/fotos/", "img.exemplo.test"],
    ["para onde o formulário envia", "form-action fora.exemplo.test", "fora.exemplo.test"],
    [
      "para onde vão os relatos",
      "report-uri https://relatos.exemplo.test/csp",
      "relatos.exemplo.test",
    ],
    ["que é um esquema inteiro", "connect-src https:", "https:"],
    ["que é qualquer lugar", "default-src *", "*"],
    [
      "de quem pode pôr a página num quadro",
      "frame-ancestors quadro.exemplo.test",
      "quadro.exemplo.test",
    ],
    ["da base dos endereços", "base-uri https://base.exemplo.test", "base.exemplo.test"],
    ["de uma diretiva que ainda não existe", "diretiva-nova *.exemplo.test:443", "*.exemplo.test"],
    ["de outro aplicativo, pelo esquema", "form-action outro-app:", "outro-app:"],
    ["numérico de IPv6", "connect-src https://[2001:db8::1]:8443", "[2001:db8::1]"],
    ["de uma só palavra, com esquema", "connect-src http://intranet", "intranet"],
    [
      "depois de outra diretiva",
      "default-src 'self'; manifest-src m.exemplo.test",
      "m.exemplo.test",
    ],
  ])("acusa endereço %s", (_caso, diretiva, endereco) => {
    const textos = [`content-security-policy: ${diretiva}`];
    expect(semFornecedor({ conectores: [], textos }, FORNECEDORES)).toEqual([
      `endereço ${endereco}`,
    ]);
  });

  it.each([
    [
      "depois de vírgula, que abre outra política",
      "trusted-types regra, connect-src v.exemplo.test",
      "v.exemplo.test",
    ],
    ["de uma só palavra, com porta", "connect-src intranet:8443", "intranet"],
    ["de uma só palavra, sem porta", "img-src intranet", "intranet"],
    ["com formato que ninguém previu", "script-src servidor_interno", "servidor_interno"],
    [
      "de uma palavra com porta, em diretiva desconhecida",
      "diretiva-nova intranet:8443",
      "intranet",
    ],
  ])("acusa endereço %s", (_caso, diretiva, endereco) => {
    const textos = [`content-security-policy: ${diretiva}`];
    expect(semFornecedor({ conectores: [], textos }, FORNECEDORES)).toEqual([
      `endereço ${endereco}`,
    ]);
  });

  it.each([
    ["sem esquema, com duas barras", "report-uri //fora.exemplo.test/relatos"],
    ["sem esquema, numa lista de origens", "connect-src 'self' //fora.exemplo.test:8443"],
    ["com duas barras, em diretiva desconhecida", "diretiva-nova //fora.exemplo.test/x"],
  ])("acusa endereço %s", (_caso, diretiva) => {
    const textos = [`content-security-policy: ${diretiva}`];
    expect(semFornecedor({ conectores: [], textos }, FORNECEDORES)).toEqual([
      "endereço fora.exemplo.test",
    ]);
  });

  it.each([
    ["com barra invertida depois da barra", "/\\fora.exemplo.test"],
    ["com três barras", "///fora.exemplo.test/x"],
    ["com duas invertidas", "\\\\fora.exemplo.test"],
    ["com esquema e uma só barra invertida", "https:\\\\fora.exemplo.test"],
    ["com nome e senha antes da máquina", "https://localhost@fora.exemplo.test"],
  ])("acusa endereço %s, como o navegador o lê", (_caso, item) => {
    const textos = [`content-security-policy: report-uri ${item}`];
    expect(semFornecedor({ conectores: [], textos }, FORNECEDORES)).toEqual([
      "endereço fora.exemplo.test",
    ]);
  });

  it.each(["relatos/csp", "csp", "./relatos", "relatos.php", "relatos.php/coleta"])(
    "report-uri é endereço a resolver: %s fica na própria origem",
    (item) => {
      const textos = [`content-security-policy: report-uri ${item}`];

      expect(semFornecedor({ conectores: [], textos }, FORNECEDORES)).toEqual([]);
      expect(foraDaLista(`report-uri ${item}`, FORNECEDORES)).toEqual([]);
    },
  );

  describe("o cabeçalho de uma resposta", () => {
    const retorno = "http://127.0.0.1:49152";
    const conferir = (politica: string, daPessoa: string[] = []) =>
      foraDaLista(politica, FORNECEDORES, daPessoa);

    it("aceita a própria origem e o que é caminho dela", () => {
      expect(conferir("default-src 'none'; form-action 'self'; report-uri /relatos")).toEqual([]);
    });

    it("aceita a origem inteira do retorno daquele pedido, e o esquema do aplicativo", () => {
      expect(conferir(`form-action 'self' ${retorno}`, [retorno])).toEqual([]);
      expect(conferir("form-action 'self' app.exemplo:", ["app.exemplo:"])).toEqual([]);
    });

    it.each([
      ["o esquema inteiro", "http:", "http:"],
      ["outra porta", "http://127.0.0.1:1", "127.0.0.1"],
      ["qualquer porta", "http://127.0.0.1:*", "127.0.0.1"],
      ["outra máquina", "https://fora.exemplo.test", "fora.exemplo.test"],
      ["outro aplicativo", "outro-app:", "outro-app:"],
    ])("não aceita %s no lugar do retorno", (_caso, item, acusado) => {
      expect(conferir(`form-action 'self' ${item}`, [retorno])).toEqual([acusado]);
    });
  });

  it("não cobra fornecedor do que fica em casa", () => {
    const textos = [
      "content-security-policy: default-src 'none'; img-src 'self' data: blob:; connect-src localhost:3000 http://127.0.0.1:*; form-action 'self' \u0024{origem}; frame-ancestors 'none'; trusted-types regra.interna; report-to grupo.de.relatos",
    ];
    expect(semFornecedor({ conectores: [], textos }, FORNECEDORES)).toEqual([]);
  });

  it("todo destino do inventário é um fornecedor da lista", () => {
    const conhecidos = new Set(FORNECEDORES.map((fornecedor) => fornecedor.id));
    const citados = INVENTARIO.flatMap((d) => ("recebe" in d ? d.recebe : []));
    expect(citados.filter((id) => !conhecidos.has(id))).toEqual([]);
  });
});
