import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("COR7 · build de produção verifica manifesto e recusa rotas de demonstração", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-cor7-"));
  try {
    const manifesto = join(pasta, "manifesto.json");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const ambiente = { ...process.env, SERVICO_AUTONOMO: "1" };
    const executar = () =>
      spawnSync(process.execPath, [script, manifesto], { encoding: "utf8", env: ambiente });
    writeFileSync(manifesto, JSON.stringify({ "/page": "app/page.js" }));
    expect(executar().status).toBe(0);
    for (const rota of ["/vitrine/page", "/isolada/page"]) {
      writeFileSync(manifesto, JSON.stringify({ [rota]: "app/exemplo.js" }));
      const recusado = executar();
      expect(recusado.status).not.toBe(0);
      expect(recusado.stderr).toContain(rota);
    }
    const pacote = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(pacote.scripts.build).toContain("verificar-producao");

    // O que vai ao navegador não pode levar a lista de senhas, que é só do servidor.
    writeFileSync(manifesto, JSON.stringify({ "/page": "app/page.js" }));
    const estaticos = join(pasta, "static");
    mkdirSync(join(estaticos, "chunks"), { recursive: true });
    const conferir = () =>
      spawnSync(process.execPath, [script, manifesto, estaticos], {
        encoding: "utf8",
        env: ambiente,
      });
    writeFileSync(join(estaticos, "chunks", "limpo.js"), "export const tela = 1;");
    expect(conferir().status).toBe(0);
    writeFileSync(
      join(estaticos, "chunks", "vazou.js"),
      `const s="sentinela-da-lista-de-senhas-que-fica-no-servidor"`,
    );
    const vazado = conferir();
    expect(vazado.status).not.toBe(0);
    expect(vazado.stderr).toContain("vazou.js");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

it("FN-07 · recusa o consentimento simulado e as credenciais sintéticas no compilado", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-fn07-"));
  try {
    const servidor = join(pasta, "server");
    mkdirSync(servidor);
    const manifesto = join(servidor, "app-paths-manifest.json");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const executar = () =>
      spawnSync(process.execPath, [script, manifesto, join(pasta, "static"), servidor], {
        encoding: "utf8",
      });
    writeFileSync(
      manifesto,
      JSON.stringify({ "/simulacao-conexoes/[servico]/route": "app/exemplo.js" }),
    );
    expect(executar().stderr).toContain("/simulacao-conexoes/");
    writeFileSync(manifesto, JSON.stringify({ "/page": "app/page.js" }));
    writeFileSync(join(servidor, "inclusao.js"), 'const teste = "segredo-simulado-acesso";');
    expect(executar().stderr).toContain("O provedor simulado entrou na produção");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

it("a verificação de produção aponta credencial ausente somente pelo nome", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-armazenamento-"));
  try {
    const manifesto = join(pasta, "manifesto.json");
    writeFileSync(manifesto, "{}");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const resultado = spawnSync(process.execPath, [script, manifesto], {
      encoding: "utf8",
      env: {
        NODE_ENV: "production",
        ARMAZENAMENTO_ORIGEM: "https://arquivos.invalid",
        ARMAZENAMENTO_REGIAO: "sintetica",
        ARMAZENAMENTO_BUCKET: "sintetico",
        ARMAZENAMENTO_NOSNIFF: "1",
        ARMAZENAMENTO_CHAVE: "teste-chave-inofensiva",
        ARMAZENAMENTO_SEGREDO: "teste-segredo-inofensivo",
      },
    });
    expect(resultado.status).not.toBe(0);
    expect(resultado.stderr).toContain("ARMAZENAMENTO_REMOCAO_CHAVE");
    expect(resultado.stderr).toContain("ARMAZENAMENTO_REMOCAO_SEGREDO");
    expect(resultado.stderr).not.toContain("inofensiv");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

it("a verificação de produção recusa publicar com as pendências das cópias de segurança", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-privacidade-"));
  try {
    const manifesto = join(pasta, "manifesto.json");
    writeFileSync(manifesto, "{}");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const resultado = spawnSync(process.execPath, [script, manifesto], {
      encoding: "utf8",
      env: { NODE_ENV: "production" },
    });
    expect(resultado.status).not.toBe(0);
    expect(resultado.stderr).toContain("Fornecedor das cópias de segurança");
    expect(resultado.stderr).toContain("País do processamento das cópias de segurança");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
