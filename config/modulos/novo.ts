import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";

const nomeValido = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function substituir(raiz: string, caminho: string, antes: string, depois: string) {
  const arquivo = join(raiz, caminho);
  const atual = readFileSync(arquivo, "utf8");
  if (!atual.includes(antes)) throw new Error(`Ponto de registro não encontrado em ${caminho}.`);
  writeFileSync(arquivo, atual.replace(antes, depois));
}

function tituloDe(id: string) {
  return id
    .split("-")
    .map((parte) => parte[0]?.toUpperCase() + parte.slice(1))
    .join(" ");
}

function criarArquivo(raiz: string, caminho: string, conteudo: string) {
  const destino = join(raiz, caminho);
  mkdirSync(join(destino, ".."), { recursive: true });
  writeFileSync(destino, conteudo);
}

export function criarModulo(id: string, semInternet: boolean, raiz = process.cwd()) {
  if (!nomeValido.test(id)) {
    throw new Error(
      "Use um identificador minúsculo, sem acentos, espaços ou sublinhados (ex.: notas-pessoais).",
    );
  }
  if (existsSync(join(raiz, "modules", id))) throw new Error(`O módulo “${id}” já existe.`);

  const titulo = tituloDe(id);
  const nome = id
    .split("-")
    .map((parte, indice) => (indice ? parte[0]?.toUpperCase() + parte.slice(1) : parte))
    .join("");
  const chave = nome[0]?.toUpperCase() + nome.slice(1);
  const pasta = `modules/${id}`;
  criarArquivo(
    raiz,
    `${pasta}/package.json`,
    `${JSON.stringify(
      {
        name: `@app/${id}`,
        private: true,
        type: "module",
        exports: {
          "./contrato": "./contrato.ts",
          "./dominio": "./dominio.ts",
          "./interface": "./interface.tsx",
          "./servidor": "./servidor.ts",
          ...(semInternet ? { "./local": "./local.ts" } : {}),
        },
        dependencies: {
          "@app/base": "workspace:*",
          "@app/painel": "workspace:*",
          "@app/servidor": "workspace:*",
          "@app/ui": "workspace:*",
        },
        devDependencies: { "@app/testes": "workspace:*", "@types/react": "19.3.4" },
        peerDependencies: { react: "19.3.1" },
      },
      null,
      2,
    )}\n`,
  );
  criarArquivo(
    raiz,
    `${pasta}/dominio.ts`,
    `/** Regras puras de ${titulo}; recebem todas as informações por parâmetro. */\nexport {};\n`,
  );
  criarArquivo(
    raiz,
    `${pasta}/contrato.ts`,
    `/** Formatos de comandos e consultas de ${titulo}. */\nexport {};\n`,
  );
  criarArquivo(
    raiz,
    `${pasta}/servidor.ts`,
    `import { definirServidor, SO_COMANDOS_E_BLOCOS } from "@app/servidor/modulo";\n\nexport const ${nome}NoServidor = definirServidor({\n  id: "${id}",\n  desativacao: SO_COMANDOS_E_BLOCOS,\n  comandos: {},\n  consultas: {},\n  inventario: [],\n  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },\n});\n`,
  );
  criarArquivo(
    raiz,
    `${pasta}/interface.tsx`,
    `import { Bloco } from "@app/ui";\n\nexport function ${chave}() {\n  return (\n    <Bloco titulo="${titulo}" icone="painel">\n      <p>Esta área ainda não tem conteúdo.</p>\n    </Bloco>\n  );\n}\n`,
  );
  if (semInternet)
    criarArquivo(
      raiz,
      `${pasta}/local.ts`,
      `/** Porta local de ${titulo}; a área começa sem registros. */\nexport const ${nome}Local = { inventario: [] as const };\n`,
    );
  criarArquivo(
    raiz,
    `${pasta}/README.md`,
    `# ${titulo}\n\nÁrea vazia criada por \`pnpm novo-modulo\`. Começa sem tabelas nem dados pessoais, tem uma página no menu e um lugar em Ajustes. ${semInternet ? "A porta local foi incluída para permitir uso sem internet." : "A área depende de conexão para recursos futuros."}\n\n- \`dominio.ts\`: regras puras.\n- \`contrato.ts\`: formatos de rede.\n- \`servidor.ts\`: comandos, consultas e inventário.\n- \`interface.tsx\`: tela inicial vazia.\n${semInternet ? "- `local.ts`: dados disponíveis sem internet.\n" : ""}\nTeste: \`pnpm vitest run ${pasta}/tests\`.\n`,
  );
  criarArquivo(
    raiz,
    `${pasta}/tests/modulo.test.ts`,
    `import { describe, expect, it } from "vitest";\nimport { ${nome}NoServidor } from "../servidor";\n\ndescribe("${titulo}", () => {\n  it("começa sem tabelas, comandos ou consultas", () => {\n    expect(${nome}NoServidor.inventario).toEqual([]);\n    expect(${nome}NoServidor.comandos).toEqual({});\n    expect(${nome}NoServidor.consultas).toEqual({});\n  });\n});\n`,
  );
  const web = join(raiz, "apps/web");
  const mac = join(raiz, "apps/mac");
  for (const app of [web, mac]) {
    const manifesto = join(app, "package.json");
    const dados = JSON.parse(readFileSync(manifesto, "utf8")) as {
      dependencies: Record<string, string>;
    };
    dados.dependencies[`@app/${id}`] = "workspace:*";
    writeFileSync(manifesto, `${JSON.stringify(dados, null, 2)}\n`);
  }
  substituir(
    raiz,
    "apps/web/servidor/montagem.ts",
    'import { tarefasNoServidor } from "@app/tarefas/servidor";',
    `import { tarefasNoServidor } from "@app/tarefas/servidor";\nimport { ${nome}NoServidor } from "@app/${id}/servidor";`,
  );
  substituir(
    raiz,
    "apps/web/servidor/montagem.ts",
    "export const MODULOS = definirModulos([\n",
    `export const MODULOS = definirModulos([\n  ${nome}NoServidor,\n`,
  );
  substituir(
    raiz,
    "apps/web/telas/painel.ts",
    'import { createElement, Fragment } from "react";',
    `import { ${chave} } from "@app/${id}/interface";\nimport { createElement, Fragment } from "react";`,
  );
  substituir(
    raiz,
    "apps/web/telas/painel.ts",
    '  {\n    id: "inteligencia-artificial",',
    `  { id: "${id}", modulo: "${id}", titulo: "${titulo}", icone: "painel", endereco: "/ajustes/${id}", lugar: { coluna: "larga", ordem: 20 }, precisaDeInternet: ${!semInternet}, Secao: ${chave} },\n  {\n    id: "inteligencia-artificial",`,
  );
  substituir(
    raiz,
    "apps/web/telas/painel.ts",
    '  { id: "drive", titulo: "Drive", endereco: ENDERECOS.drive, icone: "drive", Tela: DriveWeb },',
    `  { id: "drive", titulo: "Drive", endereco: ENDERECOS.drive, icone: "drive", Tela: DriveWeb },\n  { id: "${id}", titulo: "${titulo}", endereco: "/${id}", icone: "painel", Tela: ${chave} },`,
  );
  substituir(
    raiz,
    "apps/mac/pacote/painel.tsx",
    'import { Bloco, Botao } from "@app/ui";',
    `import { ${chave} } from "@app/${id}/interface";\nimport { Bloco, Botao } from "@app/ui";`,
  );
  substituir(
    raiz,
    "apps/mac/pacote/painel.tsx",
    '  {\n    id: "inteligencia-artificial",',
    `  { id: "${id}", modulo: "${id}", titulo: "${titulo}", icone: "painel", endereco: "/ajustes/${id}", lugar: { coluna: "larga", ordem: 20 }, precisaDeInternet: ${!semInternet}, Secao: ${chave} },\n  {\n    id: "inteligencia-artificial",`,
  );
  substituir(
    raiz,
    "apps/mac/pacote/painel.tsx",
    '  { id: "drive", titulo: "Drive", endereco: "/drive", icone: "drive", Tela: DriveMac },',
    `  { id: "drive", titulo: "Drive", endereco: "/drive", icone: "drive", Tela: DriveMac },\n  { id: "${id}", titulo: "${titulo}", endereco: "/${id}", icone: "painel", Tela: ${chave} },`,
  );
  const mapa = join(raiz, "config/fronteiras/mapa-de-modulos.json");
  const relacoes = JSON.parse(readFileSync(mapa, "utf8")) as Record<string, string[]>;
  relacoes[id] = [];
  writeFileSync(mapa, `${JSON.stringify(relacoes, null, 2)}\n`);
}

async function main() {
  const io = createInterface({ input: stdin, output: stdout });
  try {
    const id = (
      process.argv[2] ?? (await io.question("Nome do módulo (minúsculo, sem acento): "))
    ).trim();
    const semInternet = (await io.question("A área precisa funcionar sem internet? (s/n): "))
      .trim()
      .toLowerCase();
    if (!["s", "n"].includes(semInternet))
      throw new Error("Responda s ou n para a opção sem internet.");
    criarModulo(id, semInternet === "s");
    stdout.write(
      `Módulo ${id} criado. Rode pnpm install para atualizar o workspace e pnpm verificar.\n`,
    );
  } catch (erro) {
    stdout.write(`${erro instanceof Error ? erro.message : String(erro)}\n`);
    process.exitCode = 1;
  } finally {
    io.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
