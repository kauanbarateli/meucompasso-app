import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exigirBancoLocal } from "../../../packages/testes/banco-local.ts";
import {
  alvo,
  ambienteDoServico,
  anotarVersao,
  comoVoltar,
  dependenciasEmDia,
  PORTA,
  PORTA_DO_BANCO,
  PROJETO,
  pastaDeUso,
  segredos,
  versaoDaCompilacao,
} from "../regras.ts";

const nova = () => join(mkdtempSync(join(tmpdir(), "uso-")), "pasta");

describe("ambiente de uso", () => {
  it("não divide porta nem nome com o app instalado", () => {
    expect([PORTA, PORTA_DO_BANCO]).toEqual([3227, 3228]);
    expect(PROJETO).not.toContain("app-de-teste");
    expect(pastaDeUso({}, "/casa")).toContain("organizador-uso");
  });

  it("não herda do terminal banco, chave nem serviço de fora", () => {
    const ambiente = ambienteDoServico(nova(), {
      PATH: "/bin",
      BANCO_SERVICO_URL: "postgresql://x@banco.exemplo.invalid/app",
      GOOGLE_CLIENT_ID: "de-fora",
      ARMAZENAMENTO_ORIGEM: "https://de-fora.exemplo.invalid",
    });

    expect(ambiente).not.toHaveProperty("GOOGLE_CLIENT_ID");
    expect(ambiente).not.toHaveProperty("ARMAZENAMENTO_ORIGEM");
    expect(exigirBancoLocal(ambiente.BANCO_SERVICO_URL)).toMatchObject({
      host: "127.0.0.1",
      porta: PORTA_DO_BANCO,
    });
  });

  it("completa os segredos de uma versão antiga sem trocar os que já valiam", () => {
    const pasta = nova();
    mkdirSync(pasta, { recursive: true });
    const antigos = { SESSAO_SEGREDO: "a", RECIBO_CHAVE: "b", CONEXOES_CHAVES: "1:c" };
    writeFileSync(join(pasta, "segredos.json"), JSON.stringify(antigos));

    const completos = segredos(pasta);

    expect(completos).toMatchObject(antigos);
    expect(completos.EMAIL_SEGREDO).toMatch(/^1:[0-9a-f]{64}$/);
    expect(completos.CRON_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(readFileSync(join(pasta, "segredos.json"), "utf8"))).toEqual(completos);
  });

  it("deixa o registro de exclusões numa pasta desta máquina, só do dono", () => {
    const pasta = nova();
    const { EXCLUSOES_ARQUIVO } = ambienteDoServico(pasta, {});

    expect(EXCLUSOES_ARQUIVO).toBe(join(pasta, "exclusoes", "exclusoes.jsonl"));
    expect(statSync(join(pasta, "exclusoes")).mode & 0o777).toBe(0o700);
  });

  it("cria os segredos uma vez, só para o dono", () => {
    const pasta = nova();
    const primeiros = segredos(pasta);

    expect(segredos(pasta)).toEqual(primeiros);
    expect(statSync(join(pasta, "segredos.json")).mode & 0o777).toBe(0o600);
    expect(statSync(pasta).mode & 0o777).toBe(0o700);
  });
});

describe("a prova não alcança o ambiente de uso", () => {
  it("troca projeto e portas juntos", () => {
    const uso = alvo({});
    const prova = alvo({ USO_PROVA: "1", USO_PASTA: "/tmp/prova" });
    expect(prova.projeto).not.toBe(uso.projeto);
    expect([prova.porta, prova.portaDoBanco]).not.toContain(uso.porta);
    expect([prova.porta, prova.portaDoBanco]).not.toContain(uso.portaDoBanco);
  });

  it("recusa começar sem pasta própria", () => {
    expect(() => alvo({ USO_PROVA: "1" })).toThrow(/pasta/);
    expect(() => alvo({ USO_PROVA: "1", USO_PASTA: pastaDeUso({}, "/casa") }, "/casa")).toThrow(
      /pasta/,
    );
  });
});

describe("antes de atualizar", () => {
  const PROJETO_TRAVADO = "lockfileVersion: '9.0'\nimporters:\n  .:\n    pg: 1\n    yaml: 2\n";
  function copia(instalado?: string) {
    const raiz = mkdtempSync(join(tmpdir(), "uso-deps-"));
    // O arquivo do repositório tem um documento a mais, o do próprio pnpm, na frente.
    writeFileSync(join(raiz, "pnpm-lock.yaml"), `---\ndo: pnpm\n---\n${PROJETO_TRAVADO}`);
    if (instalado) {
      mkdirSync(join(raiz, "node_modules", ".pnpm"), { recursive: true });
      writeFileSync(join(raiz, "node_modules", ".pnpm", "lock.yaml"), instalado);
    }
    return raiz;
  }

  it("aceita o mesmo conteúdo em outra ordem", () => {
    const instalado = "importers:\n  .:\n    yaml: 2\n    pg: 1\nlockfileVersion: '9.0'\n";
    expect(dependenciasEmDia(copia(instalado))).toBe(true);
  });

  it("recusa o que não foi instalado, ou foi de outro pnpm-lock.yaml", () => {
    expect(dependenciasEmDia(copia())).toBe(false);
    expect(dependenciasEmDia(copia(PROJETO_TRAVADO.replace("pg: 1", "pg: 0")))).toBe(false);
  });

  it("ensina a voltar com o banco, os arquivos e a compilação anterior", () => {
    const { banco, codigo } = comoVoltar({
      pasta: "/casa/Minha Pasta",
      copia: "/casa/Minha Pasta/copias/agora.dump",
      compilacao: ".next-uso",
      comArquivos: true,
    });
    expect(banco).toContain('docker cp "/casa/Minha Pasta/copias/agora.dump" uso-local-banco-1:');
    expect(banco).toContain(
      'cp -R "/casa/Minha Pasta/copias/agora-arquivos" "/casa/Minha Pasta/arquivos.volta"',
    );
    // Cada linha segura a seguinte, e nada é apagado.
    for (const passos of [banco, codigo]) {
      const linhas = passos.split("\n");
      expect(linhas.slice(0, -1).every((linha) => linha.endsWith(" &&"))).toBe(true);
      expect(passos).not.toMatch(/dropdb|DROP |\brm /);
    }
    // Antes de parar o serviço, só se lê: o registro ilegível não pode aparecer com tudo parado.
    expect(banco.split("\n")[0]).toBe(
      '    node infra/uso/volta.ts --conferir "/casa/Minha Pasta" &&',
    );
    // O banco de agora só muda de nome depois de a cópia ter sido lida inteira.
    expect(banco.indexOf("--exit-on-error")).toBeLessThan(banco.indexOf("RENAME"));
    expect(banco).toContain("printf %s .next-uso >");
    // O que foi excluído depois da cópia sai do banco restaurado antes de ele valer, com o
    // código de agora: o da versão anterior pode não saber fazer.
    const reaplicar = 'node infra/uso/volta.ts "/casa/Minha Pasta"';
    expect(banco.indexOf("pg_restore")).toBeLessThan(banco.indexOf(reaplicar));
    expect(banco.indexOf(reaplicar)).toBeLessThan(banco.indexOf("RENAME"));
    expect(codigo).not.toContain("volta.ts");
    expect(codigo).toContain("pnpm install --frozen-lockfile");
    expect(codigo.endsWith("pnpm uso:subir")).toBe(true);
  });
});

describe("versão que o serviço responde", () => {
  it("é o commit de que a compilação saiu, e nada quando ela não o anotou", () => {
    const compilacao = mkdtempSync(join(tmpdir(), "compilacao-"));
    const raiz = mkdtempSync(join(tmpdir(), "repositorio-"));
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", raiz, "-c", "user.name=p", "-c", "user.email=p@p", ...args], {
        encoding: "utf8",
      }).trim();
    expect(versaoDaCompilacao(compilacao)).toEqual({});
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "um");
    anotarVersao(compilacao, raiz);
    // O que veio depois não muda o que está compilado.
    const compilado = git("rev-parse", "HEAD");
    git("commit", "-q", "--allow-empty", "-m", "dois");
    expect(versaoDaCompilacao(compilacao)).toEqual({ APP_VERSAO: compilado });
  });
});
