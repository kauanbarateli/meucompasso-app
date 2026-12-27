import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const PRODUCAO = { NODE_ENV: "production" } as const;
const EM_PROVA = { ...PRODUCAO, COMPILACAO_DE_PROVA: "1" };

it("COR7 · build de produção verifica manifesto e recusa rotas de demonstração", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-cor7-"));
  try {
    const manifesto = join(pasta, "manifesto.json");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const executar = () =>
      spawnSync(process.execPath, [script, manifesto], { encoding: "utf8", env: EM_PROVA });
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
    const conferir = (env: NodeJS.ProcessEnv) =>
      spawnSync(process.execPath, [script, manifesto, estaticos], {
        encoding: "utf8",
        env,
      });
    writeFileSync(join(estaticos, "chunks", "limpo.js"), "export const tela = 1;");
    expect(conferir(EM_PROVA).status).toBe(0);
    writeFileSync(
      join(estaticos, "chunks", "vazou.js"),
      `const s="sentinela-da-lista-de-senhas-que-fica-no-servidor"`,
    );
    for (const env of [PRODUCAO, EM_PROVA]) {
      const vazado = conferir(env);
      expect(vazado.status).not.toBe(0);
      expect(vazado.stderr).toContain("vazou.js");
    }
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
    const executar = (env: NodeJS.ProcessEnv) =>
      spawnSync(process.execPath, [script, manifesto, join(pasta, "static"), servidor], {
        encoding: "utf8",
        env,
      });
    writeFileSync(
      manifesto,
      JSON.stringify({ "/simulacao-conexoes/[servico]/route": "app/exemplo.js" }),
    );
    for (const env of [PRODUCAO, EM_PROVA]) {
      const resultado = executar(env);
      expect(resultado.status).not.toBe(0);
      expect(resultado.stderr).toContain("/simulacao-conexoes/");
    }
    writeFileSync(manifesto, JSON.stringify({ "/page": "app/page.js" }));
    writeFileSync(join(servidor, "inclusao.js"), 'const teste = "segredo-simulado-acesso";');
    for (const env of [PRODUCAO, EM_PROVA]) {
      const resultado = executar(env);
      expect(resultado.status).not.toBe(0);
      expect(resultado.stderr).toContain("O provedor simulado entrou na produção");
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

it("a compilação comum recusa a rota e o código que são só do ambiente de uso", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-uso-"));
  try {
    const servidor = join(pasta, "server");
    mkdirSync(servidor);
    const manifesto = join(servidor, "app-paths-manifest.json");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const executar = () =>
      spawnSync(process.execPath, [script, manifesto, join(pasta, "static"), servidor], {
        encoding: "utf8",
        env: EM_PROVA,
      });
    writeFileSync(manifesto, JSON.stringify({ "/uso/caixa/route": "app/exemplo.js" }));
    expect(executar().stderr).toContain("/uso/caixa");

    writeFileSync(manifesto, JSON.stringify({ "/page": "app/page.js" }));
    expect(executar().status).toBe(0);
    // A marca que a página leva de verdade: se ela mudar lá, este teste cai.
    const fonte = readFileSync(new URL("../servidor/caixa-de-uso.ts", import.meta.url), "utf8");
    writeFileSync(join(servidor, "inclusao.js"), fonte);
    const recusado = executar();
    expect(recusado.status).not.toBe(0);
    expect(recusado.stderr).toContain("A caixa do ambiente de uso entrou na produção");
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

it.each([
  {
    caso: "sem compilação de prova, bloqueia com as pendências das cópias de segurança",
    env: PRODUCAO,
    status: 1,
    mensagem: "Publicação bloqueada",
  },
  {
    caso: "em compilação de prova, avisa das pendências das cópias de segurança e passa",
    env: EM_PROVA,
    status: 0,
    mensagem: "Compilação de prova",
  },
])("$caso", ({ env, status, mensagem }) => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-privacidade-"));
  try {
    const manifesto = join(pasta, "manifesto.json");
    writeFileSync(manifesto, "{}");
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    const resultado = spawnSync(process.execPath, [script, manifesto], {
      encoding: "utf8",
      env,
    });
    expect(resultado.status).toBe(status);
    expect(resultado.stderr).toContain(mensagem);
    expect(resultado.stderr).toContain("Fornecedor das cópias de segurança");
    expect(resultado.stderr).toContain("País do processamento das cópias de segurança");
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

it("produção recusa desafio simulado e limites sem provedor real", () => {
  const pasta = mkdtempSync(join(tmpdir(), "producao-desafio-"));
  try {
    const manifesto = join(pasta, "manifesto.json");
    writeFileSync(manifesto, JSON.stringify({ "/page": "app/page.js" }));
    const script = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
    for (const env of [
      { ...EM_PROVA, DESAFIO_SIMULADO: "sim" },
      { ...EM_PROVA, ABUSO_LIMITES_ATIVOS: "sim" },
    ]) {
      const resultado = spawnSync(process.execPath, [script, manifesto], { encoding: "utf8", env });
      expect(resultado.status).not.toBe(0);
    }
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});
