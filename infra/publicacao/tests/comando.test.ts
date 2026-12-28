/** O comando de verdade, no que ele faz antes de tocar em banco ou em hospedagem. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { impressaoDoBanco, impressaoDoSegredo, SEGREDOS_SORTEADOS } from "../alvo.ts";
import { semSegredos } from "../lib/redacao.ts";

const PUBLICAR = fileURLToPath(new URL("../publicar.ts", import.meta.url));
const banco = "postgresql://app_migrator@127.0.0.1:1/app";
const segredos = Object.fromEntries(
  SEGREDOS_SORTEADOS.map((nome) => [nome, randomBytes(32).toString("base64url")]),
);

const chave = randomBytes(32).toString("base64");

let pasta: string;
beforeAll(() => {
  pasta = mkdtempSync(join(tmpdir(), "comando-"));
  writeFileSync(
    join(pasta, "ensaio.json"),
    JSON.stringify({
      nome: "ensaio",
      origem: "http://127.0.0.1:1",
      regiao: "local",
      projetoNaVercel: "prj_ensaio",
      impressaoDoBanco: impressaoDoBanco(banco),
      impressoesDosSegredos: Object.fromEntries(
        Object.entries({ ...segredos, CONEXOES_CHAVES: chave }).map(([nome, valor]) => [
          nome,
          impressaoDoSegredo(nome, "ensaio", valor),
        ]),
      ),
    }),
  );
});
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

const publicar = (versao: string, hospedagem = "local", variaveis: Record<string, string> = {}) =>
  spawnSync(
    process.execPath,
    [
      PUBLICAR,
      ...["--alvo", "ensaio", "--confirmar", "ensaio", "--hospedagem", hospedagem],
      ...["--ambientes", pasta, "--estado", join(pasta, "estado"), "--versao", versao],
    ],
    {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        BANCO_MIGRADOR_URL: banco,
        BANCO_SERVICO_URL: banco,
        ...segredos,
        CONEXOES_CHAVES: `1:${chave}`,
        ...variaveis,
      },
    },
  );

describe("versão que não resolve", () => {
  it("não vai à tela nem ao registro, nem cortada", () => {
    const colado = "algo-colado-por-engano-que-nao-e-versao";
    const saida = publicar(colado);
    const registro = readFileSync(join(pasta, "estado/registro.jsonl"), "utf8");

    expect(saida.status).toBe(1);
    for (const texto of [saida.stdout, saida.stderr, registro]) {
      expect(texto).not.toContain(colado.slice(0, 12));
    }
    expect(JSON.parse(registro.trim()).versao).toBe("versão inválida");
    expect(saida.stdout).toContain("ensaio: versão inválida falhou");
  });
});

describe("a conta da Vercel vem do ambiente, e é conferida antes de qualquer passo", () => {
  const token = randomBytes(24).toString("hex");
  const conta = { VERCEL_TOKEN: token, VERCEL_ORG_ID: "team_x", VERCEL_PROJECT_ID: "prj_ensaio" };
  const tentar = (variaveis: Record<string, string>) => {
    const saida = publicar("nao-existe", "vercel", variaveis);
    expect(saida.status).toBe(1);
    expect(saida.stdout).not.toContain("▶");
    expect(saida.stdout + saida.stderr).not.toContain(token);
    return saida.stderr;
  };

  it.each(Object.keys(conta))("sem %s, diz qual falta", (nome) => {
    const { [nome as keyof typeof conta]: _fora, ...resto } = conta;

    expect(tentar(resto)).toContain(`falta a variável de ambiente ${nome}`);
  });

  it("o projeto de outro ambiente é recusado", () => {
    const erro = tentar({ ...conta, VERCEL_PROJECT_ID: "prj_producao" });

    expect(erro).toContain("o projeto da Vercel não é o de ensaio");
  });

  it("o endereço da API só troca para esta máquina, porque o token vai para lá", () => {
    const erro = tentar({ ...conta, PUBLICACAO_API_DA_VERCEL: "https://exemplo.invalid" });

    expect(erro).toContain("PUBLICACAO_API_DA_VERCEL só aceita esta máquina");
  });

  it("com a conta certa, segue para os passos", () => {
    const saida = publicar("nao-existe", "vercel", conta);

    expect(saida.stderr).not.toContain("Recusado");
    expect(saida.stdout).toContain("ensaio: versão inválida falhou");
  });

  it("o token e o segredo de desvio são apagados das mensagens", () => {
    const desvio = randomBytes(24).toString("hex");

    const texto = semSegredos(`erro com ${token} e ${desvio}`, {
      VERCEL_TOKEN: token,
      VERCEL_AUTOMATION_BYPASS_SECRET: desvio,
    });

    expect(texto).toBe("erro com ▒ e ▒");
  });
});

describe("confirmação que não é uma versão", () => {
  it("é recusada antes de qualquer passo, sem ir à tela nem ao registro", () => {
    const colado = "algo-colado-por-engano-que-nao-e-versao";
    const consertar = fileURLToPath(new URL("../consertar.ts", import.meta.url));
    const saida = spawnSync(
      process.execPath,
      [
        consertar,
        ...["--alvo", "ensaio", "--confirmar", "ensaio", "--hospedagem", "local"],
        ...["--ambientes", pasta, "--estado", join(pasta, "outro"), "--liberar-versao", colado],
      ],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          BANCO_MIGRADOR_URL: banco,
          BANCO_SERVICO_URL: banco,
          ...segredos,
        },
      },
    );

    expect(saida.status).toBe(1);
    expect(saida.stderr).toMatch(/--liberar-versao pede os 12 caracteres/);
    expect(`${saida.stdout}${saida.stderr}`).not.toContain(colado.slice(0, 12));
    expect(existsSync(join(pasta, "outro/registro.jsonl"))).toBe(false);
  });
});
