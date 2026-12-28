import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const arquivo = JSON.parse(readFileSync(new URL("../../../produto.json", import.meta.url), "utf8"));

async function abrirPagina() {
  const { default: Pagina } = await import("../app/entrar/page.tsx");
  const { metadata } = await import("../app/layout.tsx");
  return { texto: renderToStaticMarkup(await Pagina()), titulo: metadata.title };
}

async function abrirCadastro() {
  vi.stubEnv("APP_ORIGEM", "http://localhost:3000");
  const { default: Pagina } = await import("../app/criar-conta/page.tsx");
  // A página espera os cabeçalhos do pedido: como no Next, desenha-se depois de ela resolver.
  return renderToStaticMarkup(await Pagina());
}

// A primeira espera da página de criar conta. Fora de um pedido, o Next não a responde.
const cabecalhos = vi.hoisted(() => vi.fn(async () => new Headers()));
vi.mock("next/headers", () => ({ headers: cabecalhos }));
// Quem carrega a fonte é a compilação do Next; fora dela, o módulo não traz função nenhuma.
vi.mock("next/font/local", () => ({ default: () => ({ variable: "" }) }));

const registrar = (...ids: string[]) =>
  vi.doMock("../servidor/montagem.ts", () => ({ MODULOS: ids.map((id) => ({ id })) }));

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

afterEach(() => {
  vi.doUnmock("../../../produto.json");
  vi.doUnmock("../servidor/montagem.ts");
  vi.unstubAllEnvs();
  vi.resetModules();
  cabecalhos.mockClear();
});

describe("página de entrada", () => {
  it("mostra o nome de produto.json no título e no texto", async () => {
    const { texto, titulo } = await abrirPagina();
    expect(titulo).toBe(arquivo.name);
    expect(texto).toContain(`<h1>${arquivo.name}</h1>`);
  });

  it("muda quando só produto.json muda", async () => {
    vi.resetModules();
    vi.doMock("../../../produto.json", () => ({
      default: { ...arquivo, name: "Nome de Teste" },
    }));
    const { texto, titulo } = await abrirPagina();
    expect(titulo).toBe("Nome de Teste");
    expect(texto).toContain("<h1>Nome de Teste</h1>");
  });
});

// A frase fala de projetos e dinheiro: a mesma regra da página pública.
describe.each([
  ["Entrar", async () => (await abrirPagina()).texto],
  ["Criar conta", abrirCadastro],
])("a frase do topo em %s", (_tela, abrir) => {
  it("não aparece sem Projetos", async () => {
    registrar("conta", "tarefas", "financas");
    expect(await abrir()).not.toContain(arquivo.tagline);
  });

  it("não aparece só com um dos dois", async () => {
    registrar("conta", "tarefas", "projetos");
    expect(await abrir()).not.toContain(arquivo.tagline);
  });

  it("aparece com projetos e finanças registrados", async () => {
    registrar("conta", "tarefas", "projetos", "financas");
    expect(await abrir()).toContain(arquivo.tagline);
  });
});

// A descrição do site segue a mesma regra: sem a frase ampla, só o que existe hoje.
describe("a descrição do site", () => {
  const descricao = async () => (await import("../app/layout.tsx")).metadata.description;

  it("sem Projetos, fala das tarefas e não promete mais", async () => {
    registrar("conta", "tarefas", "financas");
    expect(await descricao()).toBe(
      "As tarefas de hoje e as que ficaram para trás aparecem juntas no Painel.",
    );
  });

  it("com os módulos de hoje, usa a frase ampla", async () => {
    expect(await descricao()).toBe(arquivo.tagline);
  });

  it("sem tarefas, também não as promete", async () => {
    registrar("conta");
    expect(await descricao()).toBe("Organização pessoal no computador.");
  });

  it("é a frase do produto com projetos e finanças registrados", async () => {
    registrar("conta", "tarefas", "projetos", "financas");
    expect(await descricao()).toBe(arquivo.tagline);
  });
});

// Fechado, o cadastro não existe: a página responde como endereço que não há.
describe("a tela de criar conta com o cadastro fechado", () => {
  const abrir = async (origem: string, chave?: string, cabecalho = "x-forwarded-for") => {
    vi.stubEnv("APP_ORIGEM", origem);
    vi.stubEnv("CADASTRO_ABERTO", chave);
    vi.stubEnv("CABECALHO_DE_REDE", cabecalho);
    // Fora de casa, o cadastro só abre com quem responde pelos dados (LG-03).
    vi.stubEnv("RESPONSAVEL_PELOS_DADOS", "Organização de Teste");
    vi.stubEnv("CONTATO_PARA_DADOS", "dados@exemplo.test");
    const { default: Pagina } = await import("../app/criar-conta/page.tsx");
    return async () => renderToStaticMarkup(await Pagina());
  };

  it.each([
    ["fora do computador, sem a chave", "https://exemplo.invalid", undefined],
    ["no computador, com a chave desligada", "http://localhost:3000", "nao"],
  ])("responde 404 %s", async (_caso, origem, chave) => {
    const desenhar = await abrir(origem, chave);
    await expect(desenhar()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    // A recusa vem antes de qualquer espera: nada do pedido chegou a ser lido.
    expect(cabecalhos).not.toHaveBeenCalled();
  });

  it("abre fora do computador com a chave ligada e o cabeçalho de rede configurado", async () => {
    const desenhar = await abrir("https://exemplo.invalid", "sim");
    expect(await desenhar()).toContain("Criar conta");
    expect(cabecalhos).toHaveBeenCalled();
  });

  it("responde 404 fora do computador sem cabeçalho de rede, mesmo com a chave ligada", async () => {
    const desenhar = await abrir("https://exemplo.invalid", "sim", "");
    await expect(desenhar()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(cabecalhos).not.toHaveBeenCalled();
  });
});
