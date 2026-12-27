/** O ensaio apaga o ambiente: antes de conectar em qualquer coisa, confere em quê. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { exigirAlvo } from "../alvo.ts";

const ENSAIO = fileURLToPath(new URL("../ensaio.ts", import.meta.url));
const RESTAURAR = fileURLToPath(new URL("../restaurar.ts", import.meta.url));

describe("o alvo do ensaio", () => {
  it.each(["recuperacao-ensaio", "recuperacao-ensaio-2", "recuperacao-ensaio-ci"])(
    "aceita %s",
    (alvo) => {
      expect(exigirAlvo(alvo, {})).toBe(alvo);
    },
  );

  it.each([
    undefined,
    "",
    "producao",
    "app",
    "recuperacao-ensaio-",
    "recuperacao-ensaio/../outro",
    "Recuperacao-Ensaio",
    "postgresql://postgres@127.0.0.1:5432/postgres",
    "postgresql://dono@ep-exemplo.sa-east-1.aws.neon.tech/app",
  ])("recusa %s", (alvo) => {
    expect(() => exigirAlvo(alvo, {})).toThrow(/^Recusado/);
  });

  it.each([
    { DOCKER_HOST: "unix:///tmp/docker-emprestado.sock" },
    { DOCKER_HOST: "tcp://10.0.0.5:2375" },
    { DOCKER_HOST: "ssh://alguem@servidor" },
    { DOCKER_CONTEXT: "outro" },
  ])("recusa o Docker que pode não ser desta máquina: %o", (ambiente) => {
    expect(() => exigirAlvo("recuperacao-ensaio", ambiente)).toThrow(/^Recusado/);
  });

  it("o comando recusa e sai antes de chamar o Docker", () => {
    // Sem caminho nenhum, chamar `docker` falharia com outro erro.
    const saida = spawnSync(process.execPath, [ENSAIO, "--alvo", "producao"], {
      encoding: "utf8",
      env: { PATH: "" },
    });

    expect(saida.status).toBe(2);
    expect(saida.stderr).toMatch(/^Recusado: o alvo/);
  });
});

describe("o roteiro de restauração", () => {
  const chamar = (...passos: string[]) =>
    // Sem caminho nenhum, chamar `docker` falharia com outro erro.
    spawnSync(process.execPath, [RESTAURAR, ...passos], { encoding: "utf8", env: { PATH: "" } });

  it("recusa antes do Docker o alvo errado, a falta de parâmetro, o acervo e a chave ruins", () => {
    const pasta = mkdtempSync(join(tmpdir(), "roteiro-"));
    const chave = join(pasta, "chave");
    const acervo = join(pasta, "nao-existe");
    try {
      writeFileSync(chave, "curta");
      const origem = "00000000-0000-4000-8000-000000000000";
      const casos: [string[], RegExp][] = [
        [["--alvo", "producao"], /^Recusado: o alvo/],
        [["--alvo", "recuperacao-ensaio"], /informe --acervo, --chave e --origem/],
        [
          [
            "--alvo",
            "recuperacao-ensaio",
            "--acervo",
            acervo,
            "--chave",
            chave,
            "--origem",
            origem,
          ],
          /a pasta do acervo não existe/,
        ],
        [
          ["--alvo", "recuperacao-ensaio", "--acervo", pasta, "--chave", chave, "--origem", origem],
          /32 bytes em base64/,
        ],
      ];
      for (const [passos, motivo] of casos) {
        const saida = chamar(...passos);
        expect(saida.status).toBe(2);
        expect(saida.stderr).toMatch(motivo);
      }
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  });
});

describe("a posse dos contêineres do ensaio", () => {
  function ensaioComDockerFalso(contexto: string, existente: boolean) {
    const pasta = mkdtempSync(join(tmpdir(), "recusa-docker-"));
    const chamadas = join(pasta, "chamadas");
    try {
      writeFileSync(
        join(pasta, "docker"),
        String.raw`#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(chamadas)}, JSON.stringify(args) + "\n");
if (args[0] === "context" && args[1] === "show") {
  console.log(${JSON.stringify(contexto)});
} else if (args[0] === "context" && args[1] === "inspect") {
  console.log("unix:///var/run/docker.sock");
} else if (args.includes("ps") && ${existente}) {
  console.log("a".repeat(64));
} else if (args[0] === "inspect" && ${existente}) {
  console.log("recuperacao-ensaio-destino-banco-1\t" + process.cwd());
} else {
  process.exitCode = 1;
}
`,
        { mode: 0o700 },
      );
      const saida = spawnSync(process.execPath, [ENSAIO, "--alvo", "recuperacao-ensaio"], {
        encoding: "utf8",
        env: { PATH: pasta },
      });
      const pedidos = readFileSync(chamadas, "utf8")
        .trim()
        .split("\n")
        .map((linha) => JSON.parse(linha) as string[]);
      return { saida, pedidos };
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  }

  it("recusa contexto com apelido mesmo se ele anunciar o soquete local", () => {
    const { saida, pedidos } = ensaioComDockerFalso("apelido", false);
    expect(saida.status).toBe(2);
    expect(saida.stderr).toMatch(/contexto Docker/);
    expect(pedidos.every(([verbo]) => verbo === "context")).toBe(true);
  });

  it("recusa um projeto existente antes de apagar mesmo com o rótulo do andar", () => {
    const { saida, pedidos } = ensaioComDockerFalso("default", true);
    expect(saida.status).toBe(2);
    expect(saida.stderr).toMatch(/já existe.*marca/i);
    expect(pedidos.flat()).not.toContain("down");
    expect(pedidos.flat()).not.toContain("rm");
    expect(pedidos.flat()).not.toContain("run");
  });
});
