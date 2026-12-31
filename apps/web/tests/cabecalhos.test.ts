/** Toda página sai com a política de conteúdo do próprio pedido e os cabeçalhos de segurança. */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "../proxy.ts";
import { politicaDeConteudo } from "../servidor/cabecalhos.ts";
import { FORNECEDORES, foraDaLista } from "../servidor/fornecedores.ts";
import * as servico from "../servidor/montagem.ts";

const CASA = "http://localhost:3000";
const PUBLICADO = "https://app.exemplo.test";
const LOCAL_DOS_ARQUIVOS = "http://127.0.0.1:*";

/** Um endereço de cada página que existe na pasta, para a página nova entrar sozinha. */
const PAGINAS = readdirSync(fileURLToPath(new URL("../app", import.meta.url)), {
  recursive: true,
  encoding: "utf8",
})
  .filter((arquivo) => /(^|\/)page\.tsx$/.test(arquivo))
  .map((arquivo) => `/${arquivo.replace(/\/?page\.tsx$/, "")}`)
  .map((caminho) => caminho.replace("[versao]", "1").replace("[...destino]", "tarefas"));

const pedir = (caminho: string, cabecalhos: Record<string, string> = {}) =>
  proxy(new Request(`${CASA}${caminho}`, { headers: cabecalhos }));

function diretivas(politica: string): Map<string, string[]> {
  return new Map(
    politica.split(";").map((parte) => {
      const [nome = "", ...valores] = parte.trim().split(/\s+/);
      return [nome, valores];
    }),
  );
}

const numeroDe = (politica: string) => /'nonce-([^']+)'/.exec(politica)?.[1];

afterEach(() => vi.unstubAllEnvs());

describe("o que passa por aqui", () => {
  const cobre = (caminho: string) => new RegExp(`^${config.matcher[0]}$`).test(caminho);

  it("acha as páginas da pasta", () => {
    expect(PAGINAS).toEqual(expect.arrayContaining(["/", "/entrar", "/aceite", "/termos/1"]));
  });

  it.each([...PAGINAS, "/nao-existe", "/pagina.que.nao.existe", "/conteudo/x.html"])(
    "%s recebe os cabeçalhos",
    (caminho) => {
      expect(cobre(caminho)).toBe(true);
    },
  );

  it.each(["/api/sair", "/oauth/aceite", "/_next/static/a.js", "/simulacao-conexoes/google"])(
    "%s fica de fora: a resposta tem os seus, ou não é página",
    (caminho) => {
      expect(cobre(caminho)).toBe(false);
    },
  );
});

describe("a política de conteúdo", () => {
  it.each([...PAGINAS, "/privacidade/99"])("%s", async (caminho) => {
    vi.stubEnv("APP_ORIGEM", CASA);
    const resposta = await pedir(caminho);
    const politica = resposta.headers.get("content-security-policy") ?? "";
    const numero = numeroDe(politica);
    const regras = diretivas(politica);

    expect(numero).toBeTruthy();
    expect(regras.get("default-src")).toEqual(["'self'"]);
    expect(regras.get("script-src")).toEqual(["'self'", `'nonce-${numero}'`, "'strict-dynamic'"]);
    expect(regras.get("style-src")).toEqual(["'self'", `'nonce-${numero}'`]);
    expect(regras.get("style-src-attr")).toEqual(["'unsafe-inline'"]);
    expect(regras.get("object-src")).toEqual(["'none'"]);
    expect(regras.get("base-uri")).toEqual(["'none'"]);
    expect(regras.get("form-action")).toEqual(["'self'"]);
    expect(regras.get("frame-ancestors")).toEqual(["'none'"]);
    expect(politica).not.toContain("unsafe-eval");
    // O Next tira o número daqui, e a página o lê para os dois trechos embutidos.
    expect(resposta.headers.get("x-middleware-request-content-security-policy")).toBe(politica);
    expect(resposta.headers.get("x-middleware-request-x-nonce")).toBe(numero);

    expect(resposta.headers.get("x-content-type-options")).toBe("nosniff");
    expect(resposta.headers.get("referrer-policy")).toBe("same-origin");
    expect(resposta.headers.get("permissions-policy")).toBe(
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    );
  });

  it("o número muda a cada pedido, e o que o pedido traz não vale", async () => {
    const [um, dois] = await Promise.all([
      pedir("/entrar", { "x-nonce": "de-fora" }),
      pedir("/entrar"),
    ]);
    const numeros = [um, dois].map((r) => numeroDe(r.headers.get("content-security-policy") ?? ""));

    expect(numeros[0]).not.toBe(numeros[1]);
    expect(um.headers.get("x-middleware-request-x-nonce")).toBe(numeros[0]);
  });

  it("em desenvolvimento libera o que o Next pede, e só ali", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const regras = diretivas((await pedir("/entrar")).headers.get("content-security-policy") ?? "");

    expect(regras.get("script-src")).toContain("'unsafe-eval'");
    expect(regras.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("o endereço de um fornecedor entra por um lugar só: a lista", () => {
    const lista = FORNECEDORES.map((um) =>
      um.id === "armazenamento" ? { ...um, enderecos: ["arquivos.exemplo.test"] } : um,
    );
    const regras = diretivas(politicaDeConteudo("n", { APP_ORIGEM: PUBLICADO }, lista));

    expect(regras.get("connect-src")).toEqual(["'self'", "arquivos.exemplo.test"]);
    expect(regras.get("img-src")).toEqual(["'self'", "data:", "arquivos.exemplo.test"]);
    expect(foraDaLista(politicaDeConteudo("n", { APP_ORIGEM: PUBLICADO }, lista), lista)).toEqual(
      [],
    );
  });

  it("o armazenamento de verdade entra pelo ambiente, e só com a configuração inteira", () => {
    const origem = "https://arquivos.exemplo.test";
    const completo = {
      APP_ORIGEM: PUBLICADO,
      ARMAZENAMENTO_ORIGEM: origem,
      ARMAZENAMENTO_REGIAO: "sintetica",
      ARMAZENAMENTO_BUCKET: "sintetico",
      ARMAZENAMENTO_CHAVE: "chave-sintetica",
      ARMAZENAMENTO_SEGREDO: "segredo-sintetico",
      ARMAZENAMENTO_REMOCAO_CHAVE: "chave-de-remocao",
      ARMAZENAMENTO_REMOCAO_SEGREDO: "segredo-de-remocao",
    };
    const regras = diretivas(politicaDeConteudo("n", completo));

    expect(regras.get("connect-src")).toEqual(["'self'", origem]);
    expect(regras.get("img-src")).toEqual(["'self'", "data:"]);
    const incompleto = { APP_ORIGEM: PUBLICADO, ARMAZENAMENTO_ORIGEM: origem };
    expect(diretivas(politicaDeConteudo("n", incompleto)).get("connect-src")).toEqual(["'self'"]);
  });

  it("o armazenamento simulado só entra em casa", () => {
    const emCasa = politicaDeConteudo("n", { APP_ORIGEM: CASA });
    const publicado = politicaDeConteudo("n", { APP_ORIGEM: PUBLICADO });

    expect(diretivas(emCasa).get("connect-src")).toEqual(["'self'", LOCAL_DOS_ARQUIVOS]);
    expect(diretivas(publicado).get("connect-src")).toEqual(["'self'"]);
    expect(foraDaLista(emCasa, FORNECEDORES, [LOCAL_DOS_ARQUIVOS])).toEqual([]);
    expect(foraDaLista(publicado, FORNECEDORES)).toEqual([]);
  });
});

describe("o resto", () => {
  it.each([
    ["publicado", PUBLICADO, "max-age=31536000"],
    ["em casa", CASA, null],
    ["em casa com https", "https://localhost:3000", null],
  ])("HSTS: %s", async (_caso, origem, esperado) => {
    vi.stubEnv("APP_ORIGEM", origem);

    expect((await pedir("/entrar")).headers.get("strict-transport-security")).toBe(esperado);
  });

  it("endereço com ponto não renova sessão, e sai com a política", async () => {
    const cookie = { cookie: "better-auth.session_token=sintetico.sintetico" };
    const pagina = await pedir("/entrar", cookie);
    const arquivo = await pedir("/marca.svg", cookie);

    expect(pagina.headers.get("cache-control")).toBe("private, no-store");
    expect(arquivo.headers.get("cache-control")).toBeNull();
    expect(arquivo.headers.get("content-security-policy")).toBeTruthy();
  });
});

describe("isolamento da política do Cofre", () => {
  it("descarta políticas e números forjados antes de decidir a rota", async () => {
    const forjado = "nonce-forjado";
    for (const caminho of ["/cofre", "/entrar", "/api/v1/comandos", "/_next/static/a.js"]) {
      const resposta = await pedir(caminho, {
        "content-security-policy": forjado,
        "content-security-policy-report-only": forjado,
        "x-nonce": forjado,
        "x-cofre-nonce": forjado,
      });
      for (const nome of ["content-security-policy-report-only", "x-cofre-nonce"]) {
        expect(resposta.headers.get(`x-middleware-request-${nome}`)).toBeNull();
      }
      for (const nome of ["content-security-policy", "x-nonce"]) {
        expect(resposta.headers.get(`x-middleware-request-${nome}`)).not.toBe(forjado);
      }
      expect(resposta.headers.get("content-security-policy") ?? "").not.toContain(forjado);
    }
  });

  it("só a conta liberada recebe a política própria do Cofre", async () => {
    const montagem = vi.spyOn(servico, "montagem").mockReturnValue({
      identidade: {
        sessaoDe: async () => ({
          titular: "conta-sintetica",
          cabecalhos: new Headers({ "set-cookie": "sessao=antiga" }),
        }),
      },
    } as unknown as ReturnType<typeof servico.montagem>);
    const liberacao = vi.spyOn(servico, "cofreLiberado").mockReturnValue(true);
    try {
      const resposta = await pedir("/cofre", {
        cookie: "better-auth.session_token=sintetico.sintetico",
        "content-security-policy": "politica-forjada",
        "content-security-policy-report-only": "relato-forjado",
        "x-nonce": "numero-forjado",
        "x-cofre-nonce": "cofre-forjado",
      });
      const politica = resposta.headers.get("content-security-policy") ?? "";
      const nonce = resposta.headers.get("x-middleware-request-x-cofre-nonce");
      expect(nonce).toHaveLength(24);
      expect(nonce).not.toBe("cofre-forjado");
      expect(resposta.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
      expect(resposta.headers.get("x-middleware-request-content-security-policy")).toBe(politica);
      expect(
        resposta.headers.get("x-middleware-request-content-security-policy-report-only"),
      ).toBeNull();
      expect(politica).toContain("default-src 'none'");
      expect(politica).toContain("'wasm-unsafe-eval'");
      expect(politica).not.toContain("'strict-dynamic'");
      expect(politica).not.toContain("politica-forjada");
      expect(resposta.headers.getSetCookie()).toEqual([]);
    } finally {
      montagem.mockRestore();
      liberacao.mockRestore();
    }
  });

  it("a página comum recebe somente a política geral, nunca a política do Cofre", async () => {
    const resposta = await pedir("/entrar", { "x-cofre-nonce": "forjado" });
    const politica = resposta.headers.get("content-security-policy") ?? "";
    expect(politica).toContain("default-src 'self'");
    expect(politica).toContain("'strict-dynamic'");
    expect(politica).not.toContain("default-src 'none'");
    expect(politica).not.toContain("'wasm-unsafe-eval'");
    expect(resposta.headers.get("x-middleware-request-x-cofre-nonce")).toBeNull();
  });
});
