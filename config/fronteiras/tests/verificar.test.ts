import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { conferirCofre } from "../lib/cofre.ts";
import { resumoDe } from "../lib/contratos.ts";
import { conferirNome } from "../lib/nome.ts";
import { conferirTokensVisuais } from "../lib/tokens-visuais.ts";
import { REGRAS, verificarFronteiras } from "../verificar.ts";

const exemplos = fileURLToPath(new URL("../exemplos/", import.meta.url));
const script = fileURLToPath(new URL("../verificar.ts", import.meta.url));
const verificar = (nome: string) => verificarFronteiras(`${exemplos}${nome}`);

/** Cada regra, o arquivo que a viola e o que ele alcança. */
const CASOS: [regra: string, arquivo: string, alvo: string | null][] = [
  ["cofre-isolado", "modules/tarefas/dominio.ts", "modules/cofre/dominio.ts"],
  ["cofre-isolado", "modules/cofre/dominio.ts", "busca"],
  ["cofre-isolado", "modules/cofre/dominio.ts", "blocos"],
  ["cofre-isolado", "modules/cofre/dominio.ts", "vinculos"],
  ["cofre-isolado", "modules/cofre/dominio.ts", "capacidade"],
  ["cofre-isolado", "modules/cofre/dominio.ts", "modules/conta/dominio.ts"],
  ["cofre-isolado", "modules/cofre/dominio.ts", "modules/vinculos/dominio.ts"],
  ["cofre-isolado", "modules/cofre/interface.tsx", "Bloco"],
  ["cofre-isolado", "modules/cofre/interface.tsx", "acompanhamento"],
  ["cofre-isolado", "modules/cofre/interface.tsx", "Contador"],
  ["cofre-isolado", "modules/cofre/servidor.ts", "trabalho"],
  ["cofre-isolado", "modules/cofre/servidor.ts", "avisos"],
  ["cofre-isolado", "modules/cofre/servidor.ts", "assistente"],
  ["cofre-isolado", "modules/tarefas/servidor.ts", "acompanha: cofre"],
  ["cofre-isolado", "modules/tarefas/servidor.ts", "vaults"],
  ["cofre-isolado", "modules/tarefas/servidor.ts", "vault_retired_ids"],
  ["lib-privada", "modules/financas/dominio.ts", "modules/tarefas/lib/ordem.ts"],
  ["lib-privada", "apps/web/atalho.ts", "modules/tarefas/lib/ordem.ts"],
  ["camada-invertida", "modules/tarefas/dominio.ts", "apps/web/rota.ts"],
  ["camada-invertida", "packages/base/atalho.ts", "modules/tarefas/dominio.ts"],
  ["sem-ciclos", "packages/base/a.ts", "packages/base/b.ts"],
  ["relacao-fora-do-mapa", "modules/financas/dominio.ts", "modules/tarefas/dominio.ts"],
  ["ciclo-no-mapa", "config/fronteiras/mapa-de-modulos.json", "agenda → tarefas → agenda"],
  ["next-so-na-web", "modules/tarefas/interface.tsx", "next/link"],
  ["interface-sem-servidor", "modules/tarefas/interface.tsx", "modules/tarefas/servidor.ts"],
  ["interface-sem-marca", "modules/tarefas/interface.tsx", "use client"],
  ["dominio-puro", "modules/tarefas/dominio.ts", "http"],
  ["dominio-puro", "modules/tarefas/lib/agora.ts", "Date.now"],
  ["dominio-puro", "modules/notas/dominio.ts", "packages/base/relogio.ts"],
  ["dominio-puro", "packages/base/rede.ts", "fetch"],
  ["base-impura", "packages/base/tempo.ts", "new Date()"],
  ["base-impura", "packages/base/fuso.ts", "America/Sao_Paulo"],
  ["base-impura", "packages/base/espaco.ts", "Date.now"],
  ["base-impura", "packages/base/formato.ts", "Intl.DateTimeFormat sem timeZone"],
  ["base-impura", "packages/base/formato.ts", "toLocaleDateString"],
  ["base-impura", "packages/base/vazio.ts", "Intl.DateTimeFormat sem timeZone"],
  ["base-impura", "packages/base/localizado.ts", "toLocaleDateString"],
  ["base-impura", "packages/base/numero.ts", "toLocaleString"],
  ["base-impura", "packages/base/local.ts", "getHours"],
  ["base-impura", "packages/base/rede.ts", "fetch"],
  ["base-impura", "packages/base/arquivo.ts", "fs"],
  ["segredos-fora-do-lugar", "modules/conexoes/servidor.ts", "process"],
  ["segredos-fora-do-lugar", "modules/agenda/servidor.ts", "process"],
  ["segredos-fora-do-lugar", "modules/notas/servidor.ts", "process"],
  ["segredos-fora-do-lugar", "packages/conectores/email.ts", "node:process"],
  ["segredos-fora-do-lugar", "modules/desmonte/servidor.ts", "process"],
  ["segredos-fora-do-lugar", "modules/global/servidor.ts", "process"],
  ["tabela-de-portas", "modules/tarefas/contrato.ts", "packages/ui/botao.ts"],
  ["tabela-de-portas", "modules/tarefas/servidor.ts", "modules/tarefas/local.ts"],
  ["tabela-de-portas", "modules/tarefas/local.ts", "packages/conectores/email.ts"],
  ["tabela-de-portas", "modules/notas/lib/ponte.ts", "modules/notas/local.ts"],
  ["tabela-de-portas", "modules/agenda/contrato.ts", "modules/tarefas/dominio.ts"],
  ["tabela-de-portas", "modules/agenda/interface.tsx", "produto.json"],
  ["tabela-de-portas", "modules/agenda/servidor.ts", "contracts/sync/v1/comando.schema.json"],
  ["fora-da-anatomia", "modules/tarefas/atalho.ts", "atalho.ts"],
  ["fora-da-anatomia", "modules/tarefas/helpers/ordem.ts", "helpers/ordem.ts"],
  ["fora-do-workspace", "modules/tarefas", "fora do pnpm-workspace.yaml"],
  ["fora-do-workspace", "packages/solta", "sem package.json"],
  ["alias-de-caminho", "tsconfig.base.json", "paths"],
  ["alias-de-caminho", "modules/tarefas/tsconfig.json", "paths"],
  ["nome-do-produto", "apps/web/titulo.ts", "Nome de Teste"],
  ["nome-do-produto", "apps/web/curto.ts", "Ndt"],
  ["nome-do-produto", "packages/base/marca.ts", "nomeDeTeste"],
  ["nome-do-produto", "modules/nome-de-teste/dominio.ts", "nome-de-teste"],
  ["nome-do-produto", "docs/exemplo.ts", "Nome de Teste"],
  ["contrato-incompativel", "contracts/sync/v1/comando.criar.exemplo.json", null],
  ["contrato-incompativel", "contracts/sync/v1/recibo.schema.json", null],
  // Esquema e exemplo mudados juntos: só o registro do que foi publicado denuncia.
  [
    "contrato-incompativel",
    "contracts/sync/v1/aviso.simples.exemplo.json",
    "exemplo publicado mudou",
  ],
  [
    "contrato-incompativel",
    "contracts/sync/v1/aviso.antigo.exemplo.json",
    "exemplo publicado sumiu",
  ],
  [
    "contrato-incompativel",
    "contracts/sync/v1/aviso.outro.exemplo.json",
    expect.stringMatching(/^falta no registro de publicados: [0-9a-f]{64}$/) as unknown as string,
  ],
  ["camada-invertida", "packages/base/script.ts", "infra/banco/migrar.ts"],
  [
    "consulta-sem-leitura-local",
    "contracts/sync/v1/consultas-locais.json",
    "modules/tarefas/local.ts: tarefasDeHoje",
  ],
  ["import-nao-resolvido", "modules/tarefas/dominio.ts", "./lib/nao-existe.ts"],
  ["tokens-visuais", "apps/web/tela.tsx", "style.color"],
  ["porta-unica-da-ia", "apps/web/fora.ts", "packages/conectores/ia.ts"],
  ["porta-unica-da-ia", "apps/web/fora.ts", "packages/conectores/ia-adaptador.ts"],
];

describe("fronteiras", () => {
  it.each(CASOS)("%s recusa %s", async (regra, arquivo, alvo) => {
    const violacoes = await verificar(regra);
    expect(violacoes).toContainEqual(
      expect.objectContaining(alvo === null ? { regra, arquivo } : { regra, arquivo, alvo }),
    );
  });

  it.each([
    [
      "o Cofre não declara tipos vinculáveis",
      "modules/cofre/servidor.ts",
      "export const modulo = { vinculaveis: [] };",
      "vinculaveis",
    ],
    [
      "o Cofre não declara tipos da cópia",
      "modules/cofre/servidor.ts",
      "export const modulo = { copia: [] };",
      "copia",
    ],
    [
      "todas as tabelas em lista de esquemas",
      "infra/banco/migracoes/outro.sql",
      'GRANT SELECT ON ALL TABLES IN SCHEMA identity, "public" TO app_service',
      "vaults",
    ],
    [
      "exclusão do esquema público",
      "infra/banco/migracoes/outro.sql",
      'DROP SCHEMA IF EXISTS identity, "public" CASCADE',
      "vaults",
    ],
    [
      "bloco sob demanda",
      "apps/web/painel.ts",
      'import { lazy } from "react"; const Bloco = lazy(() => import("@app/cofre/interface")); export const b = { id: "conta", Bloco };',
      "Bloco",
    ],
    [
      "contador embrulhado",
      "apps/mac/painel.ts",
      'import { lazy } from "react"; const Tela = lazy(() => import("@app/cofre/interface")); function Peca() { return Tela; } export const t = { id: "conta", Contador: Peca };',
      "Contador",
    ],
    [
      "privilégio padrão no esquema público",
      "infra/banco/migracoes/outro.sql",
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO app_service",
      "vaults",
    ],
    [
      "aspas com traços antes de SQL",
      "infra/banco/migracoes/outro.sql",
      "SELECT '--'; DROP TABLE vaults;",
      "vaults",
    ],
    [
      "contador sob demanda",
      "apps/mac/painel.ts",
      'import { lazy } from "react"; export const t = { id: "conta", Contador: lazy(() => import("@app/cofre/interface")) };',
      "Contador",
    ],
    [
      "lista de tabelas",
      "infra/banco/migracoes/outro.sql",
      "DROP TABLE IF EXISTS tasks, vaults",
      "vaults",
    ],
    [
      "privilégio no esquema público",
      "infra/banco/migracoes/outro.sql",
      "GRANT SELECT ON ALL TABLES IN SCHEMA public TO app_service",
      "vaults",
    ],
    ["cópia de tabela", "infra/banco/migracoes/outro.sql", "COPY vaults TO STDOUT", "vaults"],
    [
      "acompanhamento de bloco",
      "apps/web/painel.ts",
      'export const b = { id: "conta", acompanhamento: { consulta: "situacaoDoCofre" } };',
      "acompanhamento",
    ],
    [
      "grant",
      "infra/banco/migracoes/outro.sql",
      "GRANT SELECT ON public.vaults TO app_service",
      "vaults",
    ],
    ["política", "infra/banco/migracoes/outro.sql", "DROP POLICY p ON public.vaults", "vaults"],
    [
      "gatilho",
      "infra/banco/migracoes/outro.sql",
      "CREATE TRIGGER t AFTER INSERT ON public.vaults",
      "vaults",
    ],
    [
      "alteração",
      "infra/banco/migracoes/outro.sql",
      "ALTER TABLE IF EXISTS public.vaults",
      "vaults",
    ],
    [
      "lista no FROM",
      "modules/tarefas/servidor.ts",
      'db.query("SELECT 1 FROM tasks, vaults")',
      "vaults",
    ],
    [
      "comentário no SQL",
      "modules/tarefas/servidor.ts",
      'db.query("SELECT 1 FROM /**/ vaults")',
      "vaults",
    ],
    ["tabela concatenada", "modules/tarefas/servidor.ts", 'db.selectFrom("vau" + "lts")', "vaults"],
    [
      "constante",
      "modules/tarefas/servidor.ts",
      'const tipos = ["cofre"]; export const m = { acompanha: tipos };',
      "acompanha: cofre",
    ],
    [
      "atalho",
      "modules/tarefas/servidor.ts",
      'const acompanha = ["cofre"]; export const m = { acompanha };',
      "acompanha: cofre",
    ],
    [
      "bloco na casca",
      "apps/web/painel.ts",
      'import { Quadro as Q } from "@app/cofre/interface"; export const b = { id: "conta", Bloco: Q };',
      "Bloco",
    ],
    [
      "contador na casca",
      "apps/mac/painel.ts",
      'export const t = { id: "cofre", Contador: () => 1 };',
      "Contador",
    ],
    [
      "import concatenado",
      "modules/tarefas/servidor.ts",
      'import("../co" + "fre/dominio.ts")',
      "../cofre/dominio.ts",
    ],
    [
      "createRequire",
      "modules/tarefas/servidor.ts",
      'import { createRequire } from "node:module"; const carregar = createRequire(import.meta.url); carregar("../cofre/dominio.ts");',
      "../cofre/dominio.ts",
    ],
    [
      "operação em pacote",
      "packages/cliente/dados.ts",
      'cliente.consultar("situacaoDoCofre")',
      "situacaoDoCofre",
    ],
    ...["recomecarCofre", "trocarCofrePorSenha", "trocarCofrePorRecuperacao"].map(
      (nome) =>
        [
          "operação nova em pacote",
          "packages/cliente/dados.ts",
          `cliente.enviar("${nome}")`,
          nome,
        ] as [string, string, string, string],
    ),
  ])("isola o Cofre em %s", (_caso, arquivo, fonte, alvo) => {
    const raiz = mkdtempSync(join(tmpdir(), "cofre-isolado-"));
    try {
      const caminho = join(raiz, arquivo);
      mkdirSync(dirname(caminho), { recursive: true });
      writeFileSync(caminho, fonte);
      expect(conferirCofre(raiz, [arquivo])).toContainEqual({
        regra: "cofre-isolado",
        arquivo,
        alvo,
      });
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it("reconhece as palavras de uma marca cadastrada sem espaço", () => {
    const raiz = mkdtempSync(join(tmpdir(), "marca-"));
    try {
      writeFileSync(
        join(raiz, "produto.json"),
        JSON.stringify({ name: "BarcoAzul", short_name: "BarcoAzul" }),
      );
      for (const alvo of ["BarcoAzul", "barco azul", "BARCO_AZUL", "barco-azul"]) {
        writeFileSync(join(raiz, "tela.ts"), alvo);
        expect(conferirNome(raiz, ["produto.json", "tela.ts"])).toEqual([
          { regra: "nome-do-produto", arquivo: "tela.ts", alvo },
        ]);
      }
      writeFileSync(join(raiz, "tela.ts"), "barco");
      expect(conferirNome(raiz, ["tela.ts"])).toEqual([]);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it("aceita o uso legítimo", async () => {
    expect(await verificar("limpo")).toEqual([]);
  });

  it("o comando falha para cada tentativa de integrar o Cofre", () => {
    const saida = spawnSync(process.execPath, [script, `${exemplos}cofre-isolado`], {
      encoding: "utf8",
    });
    expect(saida.status).toBe(1);
    for (const alvo of CASOS.filter(([regra]) => regra === "cofre-isolado").map(
      ([, , alvo]) => alvo,
    )) {
      expect(saida.stderr).toMatch(new RegExp(`cofre-isolado: .* → ${alvo}\\n`));
    }
  });

  it("confere os tipos de uma pasta nova sem ninguém precisar listá-la", () => {
    const repositorio = fileURLToPath(new URL("../../../", import.meta.url));
    const raiz = mkdtempSync(join(tmpdir(), "tipos-"));
    try {
      cpSync(`${exemplos}fora-da-compilacao`, raiz, { recursive: true });
      for (const arquivo of ["tsconfig.base.json", "tsconfig.areas.json"]) {
        cpSync(join(repositorio, arquivo), join(raiz, arquivo));
      }
      symlinkSync(join(repositorio, "node_modules"), join(raiz, "node_modules"));
      const saida = spawnSync(
        join(repositorio, "node_modules/.bin/tsc"),
        ["-p", "tsconfig.areas.json", "--incremental", "false"],
        { cwd: raiz, encoding: "utf8" },
      );
      unlinkSync(join(raiz, "node_modules"));

      expect(saida.status).not.toBe(0);
      expect(saida.stdout).toContain("modules/tarefas/dominio.ts");
      expect(saida.stdout).toContain("packages/novo/a.ts");
      expect(saida.stdout).toContain("infra/banco/novo.ts");
      expect(readFileSync(join(repositorio, "tsconfig.json"), "utf8")).toContain(
        "./tsconfig.areas.json",
      );
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it("diz o que usar no lugar de toLocaleString", async () => {
    const violacoes = await verificarFronteiras(`${exemplos}base-impura`);

    expect(violacoes).toContainEqual({
      regra: "base-impura",
      arquivo: "packages/base/numero.ts",
      alvo: "toLocaleString",
      detalhe: expect.stringMatching(/Intl\.NumberFormat.*Intl\.DateTimeFormat com timeZone/),
    });
  });

  it("diz o que o domínio alcança pelo interior, inclusive biblioteca", async () => {
    const violacoes = await verificarFronteiras(`${exemplos}tabela-de-portas`);

    expect(violacoes).toContainEqual({
      regra: "dominio-puro",
      arquivo: "modules/agenda/dominio.ts",
      alvo: expect.stringContaining("node_modules/ajv/"),
    });
  });

  it("segue o nome de pacote do workspace até o módulo", async () => {
    const raiz = mkdtempSync(join(tmpdir(), "fronteiras-"));
    const criar = (caminho: string, texto: string) => {
      mkdirSync(dirname(join(raiz, caminho)), { recursive: true });
      writeFileSync(join(raiz, caminho), texto);
    };
    try {
      criar(
        "modules/tarefas/package.json",
        '{ "name": "@app/tarefas", "exports": { "./dominio": "./dominio.ts" } }',
      );
      criar("modules/tarefas/dominio.ts", "export const tarefa = 1;");
      criar("modules/tarefas/lib/ordem.ts", "export const ordem = 1;");
      criar(
        "modules/financas/dominio.ts",
        'import { tarefa } from "@app/tarefas/dominio";\nimport { ordem } from "@app/tarefas/lib/ordem";\nexport const total = [tarefa, ordem];',
      );
      mkdirSync(join(raiz, "modules/financas/node_modules/@app"), { recursive: true });
      symlinkSync("../../../tarefas", join(raiz, "modules/financas/node_modules/@app/tarefas"));

      const violacoes = await verificarFronteiras(raiz);
      expect(violacoes).toContainEqual({
        regra: "relacao-fora-do-mapa",
        arquivo: "modules/financas/dominio.ts",
        alvo: "modules/tarefas/dominio.ts",
      });
      expect(violacoes).toContainEqual(
        expect.objectContaining({ regra: "lib-privada", alvo: "@app/tarefas/lib/ordem" }),
      );
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it("não deixa reescrever o registro do que a branch publicada já tem", async () => {
    const raiz = mkdtempSync(join(tmpdir(), "contratos-"));
    const git = (...argumentos: string[]) =>
      spawnSync(
        "git",
        ["-c", "user.name=teste", "-c", "user.email=teste@exemplo.invalid", ...argumentos],
        { cwd: raiz, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
      );
    const publicar = (campo: string) => {
      const pasta = join(raiz, "contracts/sync/v1");
      mkdirSync(pasta, { recursive: true });
      writeFileSync(join(pasta, "a.schema.json"), `{"type":"object","required":["${campo}"]}`);
      writeFileSync(join(pasta, "a.um.exemplo.json"), `{"${campo}":1}`);
      writeFileSync(
        join(raiz, "contracts/publicado.json"),
        JSON.stringify({ "sync/v1/a.um.exemplo.json": resumoDe({ [campo]: 1 }) }),
      );
    };
    try {
      git("init", "--initial-branch=construcao");
      publicar("antes");
      git("add", "-A");
      git("commit", "-m", "publica");
      git("checkout", "-b", "ticket");
      expect(await verificarFronteiras(raiz)).toEqual([]);

      publicar("depois");
      expect(await verificarFronteiras(raiz)).toEqual([
        {
          regra: "contrato-incompativel",
          arquivo: "contracts/publicado.json",
          alvo: "registro reescrito: sync/v1/a.um.exemplo.json",
        },
      ]);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it("tem um exemplo para cada regra", () => {
    const comExemplo = new Set(readdirSync(exemplos));
    expect(REGRAS.filter((regra) => !comExemplo.has(regra))).toEqual([]);
    expect([...new Set(CASOS.map(([regra]) => regra))].sort()).toEqual([...REGRAS].sort());
  });

  it("o comando falha, cita a regra e mostra o caminho do import", () => {
    const saida = spawnSync(process.execPath, [script, `${exemplos}lib-privada`], {
      encoding: "utf8",
    });
    expect(saida.status).toBe(1);
    expect(saida.stderr).toContain("lib-privada");
    expect(saida.stderr).toContain("modules/financas/dominio.ts → modules/tarefas/lib/ordem.ts");
  });
});

describe("tokens visuais", () => {
  it("recusa literais, primitivos e style não verificável nas áreas de tela", async () => {
    const violacoes = (await verificar("tokens-visuais")).filter(
      (v) => v.regra === "tokens-visuais",
    );
    expect(violacoes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ arquivo: "apps/web/tela.tsx", alvo: "style.color" }),
        expect.objectContaining({ arquivo: "apps/web/tela.tsx", alvo: "style externo" }),
        expect.objectContaining({ arquivo: "apps/web/tela.tsx", alvo: "style espalhado" }),
        expect.objectContaining({
          arquivo: "modules/tarefas/interface.tsx",
          alvo: "style.padding",
        }),
        expect.objectContaining({ arquivo: "apps/web/estilos.css", alvo: "color" }),
        expect.objectContaining({ arquivo: "apps/web/primitivo.css", alvo: "primitivo" }),
        expect.objectContaining({ arquivo: "apps/web/tela.tsx", alvo: "primitivo" }),
        ...["color", "box-shadow", "border-radius", "padding", "font", "transition"].map((alvo) =>
          expect.objectContaining({ arquivo: "packages/ui/estilos.css", alvo }),
        ),
      ]),
    );
  });
});

describe("COR5 · permissão de tokens em CSS", () => {
  it("aceita layout, funções e acessibilidade; recusa valores livres e tokens desconhecidos", () => {
    const raiz = mkdtempSync(join(tmpdir(), "tokens-corr5-"));
    const criar = (arquivo: string, texto: string) => {
      mkdirSync(dirname(join(raiz, arquivo)), { recursive: true });
      writeFileSync(join(raiz, arquivo), texto);
    };
    try {
      criar(
        "packages/ui/tokens.css",
        "/* --mc-fantasma: red; */ :root { --mc-cor-preta: #000; --mc-texto: var(--mc-cor-preta); --mc-space: 8px; --mc-ruim: var(--mc-nao-existe); }",
      );
      criar(
        "apps/web/aceito.css",
        `.exemplo { width: 240px; display: grid; grid-template-columns: 1fr 2fr; padding: clamp(var(--mc-space), calc(var(--mc-space) + env(safe-area-inset-top)), max(var(--mc-space), 100%)); color: var(--mc-texto); border-radius: 50%; font-variant-numeric: tabular-nums; opacity: unset; fill: currentColor; stroke: transparent; } @media (forced-colors: active) { .exemplo { color: CanvasText; border-color: Canvas; } }`,
      );
      criar(
        "modules/tarefas/ruim.css",
        `.exemplo { opacity: .5; filter: blur(2px); fill: red; stroke: #fff; color: var(--mc-inexistente); background: var(--mc-fantasma); --mc-inventado: red; }`,
      );
      criar("apps/web/tokens.css", ":root { --mc-texto: red; }");
      criar(
        "apps/web/estilo.tsx",
        `export const a = <div style={{ "--mc-texto": "red", "--cor": "var(--mc-nao-existe)" }} />;`,
      );
      const arquivos = [
        "packages/ui/tokens.css",
        "apps/web/aceito.css",
        "modules/tarefas/ruim.css",
        "apps/web/tokens.css",
        "apps/web/estilo.tsx",
      ];
      const violacoes = conferirTokensVisuais(raiz, arquivos);
      expect(violacoes.filter((v) => v.arquivo === "apps/web/aceito.css")).toEqual([]);
      expect(violacoes).toContainEqual(
        expect.objectContaining({ arquivo: "packages/ui/tokens.css", alvo: "token inexistente" }),
      );
      for (const alvo of [
        "opacity",
        "filter",
        "fill",
        "stroke",
        "color",
        "background",
        "--mc-inventado",
      ])
        expect(violacoes).toContainEqual(
          expect.objectContaining({ arquivo: "modules/tarefas/ruim.css", alvo }),
        );
      expect(violacoes).toContainEqual(expect.objectContaining({ arquivo: "apps/web/tokens.css" }));
      expect(violacoes).toContainEqual(
        expect.objectContaining({ arquivo: "apps/web/estilo.tsx", alvo: "style.--mc-texto" }),
      );
      expect(violacoes).toContainEqual(
        expect.objectContaining({ arquivo: "apps/web/estilo.tsx", alvo: "token inexistente" }),
      );
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });
});
