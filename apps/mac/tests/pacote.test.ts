/** O que vai instalado com o app: só interface. Compila de verdade e examina o resultado. */
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { lerProduto } from "@app/base/produto";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let pasta: string;
let arquivos: string[];
let modulos: string[];

beforeAll(async () => {
  pasta = await mkdtemp(join(tmpdir(), "pacote-"));
  const saida = await build({
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    logLevel: "error",
    build: { outDir: pasta },
  });
  modulos = [saida]
    .flat()
    .flatMap((resultado) =>
      "output" in resultado
        ? resultado.output.flatMap((parte) => (parte.type === "chunk" ? parte.moduleIds : []))
        : [],
    );
  const lidos = await readdir(pasta, { recursive: true, withFileTypes: true });
  arquivos = lidos
    .filter((item) => item.isFile())
    .map((item) => relative(pasta, join(item.parentPath, item.name)));
}, 120_000);

afterAll(() => rm(pasta, { recursive: true, force: true }));

describe("pacote do app de Mac", () => {
  it("leva o Painel e a vitrine", () => {
    expect(arquivos).toEqual(expect.arrayContaining(["index.html", "vitrine.html"]));
    expect(modulos.some((id) => id.endsWith("modules/tarefas/interface.tsx"))).toBe(true);
    expect(modulos.some((id) => id.endsWith("apps/web/vitrine-interface.tsx"))).toBe(true);
  });

  it.each(["assinatura", "icone"] as const)("leva %s da web sem alterações", async (key) => {
    const path = lerProduto().marca[key]?.replace(/^\.?\//, "");
    if (!path) throw new Error(`Falta configurar a marca (${key}).`);
    const original = await readFile(new URL(`../../web/public/${path}`, import.meta.url));
    expect(await readFile(join(pasta, path))).toEqual(original);
  });

  it("monta as duas paletas com os traços originais e sem estilo interno", async () => {
    const html = await readFile(join(pasta, "index.html"), "utf8");
    expect(html).toContain('href="/assinatura-mac.css"');
    const css = await readFile(join(pasta, "assinatura-mac.css"), "utf8");
    const original = lerProduto().marca.assinatura;
    if (!original) throw new Error("Assinatura ausente.");
    const ler = (arquivo: string) => readFile(join(pasta, arquivo), "utf8");
    const tracos = (svg: string) =>
      svg.replace(/<style>[\s\S]*?<\/style>/, "").replace(/fill="[^"]+"/g, "");
    const desenho = tracos(await ler(original));
    for (const tema of ["claro", "grafite"]) {
      const arquivo = `assinatura-${tema}.svg`;
      expect(css).toContain(arquivo);
      const svg = await ler(arquivo);
      expect(svg).not.toContain("<style");
      expect(tracos(svg)).toEqual(desenho);
    }
  });

  it("copia o aviso de cada biblioteca de terceiro que leva", async () => {
    const avisos = await readFile(join(pasta, "licencas.txt"), "utf8");
    const pacotes = new Set(
      modulos.flatMap((id) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(id)?.[1] ?? []),
    );
    expect(pacotes).toContain("react-dom");
    for (const nome of pacotes) expect(avisos, nome).toContain(`\n## ${nome} `);
    // A fonte não é módulo de script: o aviso vem do pacote de interface, inteiro.
    expect(avisos).toContain("The DM Sans Project Authors");
    expect(avisos).toContain("SIL OPEN FONT LICENSE");
  });

  it("não traz código de servidor", () => {
    const proibidos = modulos.filter((id) =>
      /packages\/(servidor|testes|conectores)\/|\/servidor\.ts$|\/servidor\/|\/infra\/|node_modules\/(pg|kysely|better-auth|@neondatabase)\/|^node:|__vite-browser-external|\/roteiro\/|\/tests\//.test(
        id,
      ),
    );
    expect(modulos.length).toBeGreaterThan(20);
    expect(proibidos).toEqual([]);
  });

  it("não traz segredo, ambiente nem mapa de código-fonte", async () => {
    // Só o que a página carrega: nada de `.map`, `.env` ou configuração.
    expect(
      arquivos.filter(
        (a) => ![".html", ".js", ".css", ".woff2", ".txt", ".svg", ".webp"].includes(extname(a)),
      ),
    ).toEqual([]);
    for (const arquivo of arquivos.filter((a) => extname(a) !== ".woff2")) {
      const texto = await readFile(join(pasta, arquivo), "utf8");
      for (const marca of [
        "BANCO_SERVICO_URL",
        "SESSAO_SEGREDO",
        "RECIBO_CHAVE",
        "CRON_SECRET",
        "postgres://",
        "postgresql://",
        "senha-sintetica",
        "@exemplo.invalid",
        "app_service",
        "sourceMappingURL",
        "process.env",
      ]) {
        expect(texto.includes(marca), `${marca} em ${arquivo}`).toBe(false);
      }
    }
  });
});
