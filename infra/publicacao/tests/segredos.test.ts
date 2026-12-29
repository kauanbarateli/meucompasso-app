import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buscarSegredos } from "../segredos.ts";

// Montados em pedaços: inteiros neste arquivo, a própria busca os acharia.
const sorteio = () => randomBytes(24).toString("hex");
const token = () => ["gh", "p_", sorteio().slice(0, 36)].join("");
const endereco = (senha: string) =>
  ["postgresql:/", `/dono:${senha}@banco.exemplo.invalid/app`].join("");

let raiz: string;
const git = (...argumentos: string[]) => {
  const saida = spawnSync("git", ["-C", raiz, ...argumentos], { encoding: "utf8" });
  if (saida.status !== 0) throw new Error(saida.stderr);
  return saida.stdout.trim();
};
const gravar = (arquivo: string, texto: string) => {
  mkdirSync(dirname(join(raiz, arquivo)), { recursive: true });
  writeFileSync(join(raiz, arquivo), texto);
};
const confirmar = () => {
  git("add", "--all");
  git("commit", "--quiet", "--allow-empty", "--message", "passo");
  return git("rev-parse", "--short=12", "HEAD");
};
const achados = (valores: string[] = []) =>
  buscarSegredos(raiz, { valores }).map(({ onde, linha }) => `${onde}:${linha}`);

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), "segredos-"));
  git("init", "--quiet");
  git("config", "user.name", "Ensaio");
  git("config", "user.email", "ensaio@exemplo.invalid");
  gravar(".gitignore", "guardado.txt\n.next/\n");
  confirmar();
});
afterEach(() => rmSync(raiz, { recursive: true, force: true }));

describe("busca de segredos", () => {
  it("repositório limpo passa", () => {
    gravar("a.ts", "export const chave = process.env.RECIBO_CHAVE;\n");
    confirmar();

    expect(achados()).toEqual([]);
  });

  it.each([
    ["token", token()],
    ["endereço com senha", endereco(sorteio())],
    ["variável de segredo com valor", `SESSAO_SEGREDO: "${sorteio()}"`],
    ["senha do Neon", ["npg", sorteio().slice(0, 20)].join("_")],
    ["chave privada", [`-----BEGIN ${"PRIVATE"} KEY-----`, sorteio() + sorteio()].join("\\n")],
    ["segredo do cliente do Google", ["GOCSPX", sorteio().slice(0, 28)].join("-")],
  ])("aponta arquivo e linha de %s", (_caso, segredo) => {
    gravar("src/a.ts", `// um\nconst x = 1;\n${segredo}\n`);

    expect(achados()).toEqual(["src/a.ts:3"]);
  });

  it.each([
    endereco("p"),
    endereco("$SENHA_DO_PASSO"),
    endereco(["senha", "falsa", "1"].join("-")),
    ["npg", "MarcadorSintetico123"].join("_"),
  ])("deixa passar o que se declara de mentira: caso %#", (texto) => {
    gravar("a.ts", `${texto}\n`);

    expect(achados()).toEqual([]);
  });

  it("uma palavra comum em senha não a absolve", () => {
    gravar("a.ts", `${endereco(["minha", "senha", sorteio()].join("-"))}\n`);

    expect(achados()).toEqual(["a.ts:1"]);
  });

  it("acha no histórico o que já saiu do arquivo, com o commit", () => {
    gravar("a.ts", `\n${token()}\n`);
    const commit = confirmar();
    gravar("a.ts", "limpo\n");
    confirmar();

    expect(achados()).toEqual([`${commit}:a.ts:2`]);
  });

  it("não abre o que o Git ignora", () => {
    gravar("guardado.txt", token());

    expect(achados()).toEqual([]);
  });

  it("recusa arquivo de ambiente versionado pelo nome, sem abrir", () => {
    gravar(".env.local", "conteudo\n");
    const commit = confirmar();

    expect(buscarSegredos(raiz)).toEqual([
      { onde: ".env.local", linha: 0, regra: "arquivo de ambiente no repositório" },
      { onde: `${commit}:.env.local`, linha: 0, regra: "arquivo de ambiente no repositório" },
    ]);
  });

  it.each([
    "apps/web/.next/static/chunks/a.js",
    "apps/web/.next/server/chunks/a.js.map",
    "apps/web/.next/server/app/index.html",
    "apps/mac/pacote/dist/a.js",
  ])("olha o código entregue: %s", (arquivo) => {
    gravar(".gitignore", ".next/\ndist/\n");
    gravar(arquivo, `${token()}\n`);

    expect(achados()).toEqual([`${arquivo}:1`]);
  });

  it("acha o valor de um segredo do ambiente mesmo sem formato conhecido", () => {
    const valor = "um valor qualquer sem formato";
    gravar("apps/web/.next/static/a.js", `ok\nx="${valor}"\n`);

    expect(achados([valor])).toEqual(["apps/web/.next/static/a.js:2"]);
  });

  it("recusa histórico pela metade", () => {
    confirmar();
    const raso = `${raiz}-raso`;
    spawnSync("git", ["clone", "--quiet", "--depth", "1", `file://${raiz}`, raso]);
    try {
      expect(() => buscarSegredos(raso)).toThrow(/histórico/);
    } finally {
      rmSync(raso, { recursive: true, force: true });
    }
  });

  it("o comando recusa sem mostrar o valor, nem um pedaço dele", () => {
    const valor = token();
    gravar("a.ts", `${valor}\n`);
    const comando = fileURLToPath(new URL("../segredos.ts", import.meta.url));

    const saida = spawnSync(process.execPath, [comando, raiz], { encoding: "utf8" });

    expect(saida.status).toBe(1);
    expect(saida.stderr).toContain("a.ts:1");
    expect(saida.stdout + saida.stderr).not.toContain(valor.slice(4, 12));
  });
});

describe("exceção do histórico", () => {
  const REGRA = "variável de segredo com valor";
  const linha = () => `SESSAO_SEGREDO: "${sorteio()}"`;
  const montar = () => {
    const falsa = linha();
    gravar("a.ts", `${falsa}\n`);
    const commit = confirmar();
    git("rm", "--quiet", "a.ts");
    confirmar();
    const excecao = {
      commit,
      arquivo: "a.ts",
      linha: 1,
      regra: REGRA,
      resumo: createHash("sha256").update(falsa).digest("hex"),
      motivo: "sintético",
    };
    return { falsa, excecao };
  };
  const com = (excecoes: ReturnType<typeof montar>["excecao"][]) =>
    buscarSegredos(raiz, { excecoes }).map(({ onde, linha }) => `${onde}:${linha}`);

  it("a exata passa", () => {
    const { excecao } = montar();

    expect(com([])).toEqual([`${excecao.commit}:a.ts:1`]);
    expect(com([excecao])).toEqual([]);
  });

  it("o mesmo valor em outro arquivo ou outra linha, em outro commit, continua acusado", () => {
    const { falsa, excecao } = montar();
    gravar("b.ts", `// outro\n${falsa}\n`);
    const outroArquivo = confirmar();
    git("rm", "--quiet", "b.ts");
    confirmar();
    gravar("a.ts", `// de novo\n${falsa}\n`);
    const outraLinha = confirmar();
    git("rm", "--quiet", "a.ts");
    confirmar();

    expect(com([excecao])).toEqual([`${outroArquivo}:b.ts:2`, `${outraLinha}:a.ts:2`]);
  });

  it("não vale para o arquivo de hoje", () => {
    const { falsa, excecao } = montar();
    gravar("a.ts", `${falsa}\n`);

    expect(com([excecao])).toEqual(["a.ts:1"]);
  });

  it("a que não casa com nada derruba, e a de um commit que não está aqui não conta", () => {
    const { excecao } = montar();
    const errada = { ...excecao, linha: 7 };

    expect(com([excecao, errada])).toEqual([`${excecao.commit}:a.ts:7`]);
    expect(com([excecao, { ...errada, commit: "0".repeat(12) }])).toEqual([]);
  });
});
