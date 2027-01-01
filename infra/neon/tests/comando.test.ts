/**
 * O que o comando recusa. As combinações de opções são provadas chamando a função que lê os
 * argumentos; de cada grupo, um ou dois casos rodam o comando inteiro, em outro processo, para
 * provar a ordem: recusar antes de chamar o CLI ou de preparar. Ali o `neon` do `PATH` é um de
 * mentira que só anota o que lhe pedem, e o `HOME` é vazio: o CLI de verdade não é achado.
 * Cada caso de processo tem a sua pasta, o seu CLI e o seu registro: rodam ao mesmo tempo.
 */
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { lerArgumentos, lerEsperaDeTeste, recusarSaidaComResultado } from "../argumentos.ts";
import { VERSAO_DE_MENTIRA } from "../cli.ts";

const NOME = "--nome-do-projeto=ensaio-sintetico";
const PROJETO = "--projeto=projeto-sintetico-123";
const PROVA = fileURLToPath(new URL("../prova.ts", import.meta.url));
const PROVAS = fileURLToPath(new URL("../../../docs/provas/PR-03", import.meta.url));
const VERSAO = "--version --no-analytics";

const pastas: string[] = [];
afterAll(() => {
  for (const pasta of pastas) rmSync(pasta, { recursive: true, force: true });
});

function montar(versao = VERSAO_DE_MENTIRA) {
  const pasta = mkdtempSync(join(tmpdir(), "pr-03-comando-"));
  pastas.push(pasta);
  const pedidos = join(pasta, "pedidos.txt");
  const registro = join(pasta, "registro.json");
  const projetoJson = '{"id":"projeto-sintetico-123","name":"ensaio-sintetico"}';
  writeFileSync(
    join(pasta, "neon"),
    `#!/bin/sh
echo "$*" >> '${pedidos}'
case "$1" in
  --version) echo '${versao}' ;;
  projects) echo '${projetoJson}' ;;
  *) echo '[]' ;;
esac
`,
  );
  chmodSync(join(pasta, "neon"), 0o755);
  writeFileSync(registro, JSON.stringify({ formato: 1, criacoes: {}, pendentes: [] }));

  const rodar = (argumentos: string[], ambiente: Record<string, string> = {}) =>
    new Promise<{ status: number; tela: string; pedidos: string[] }>((resolver) => {
      execFile(
        process.execPath,
        [PROVA, ...argumentos],
        {
          env: { PATH: pasta, HOME: pasta, TMPDIR: pasta, ...ambiente },
          encoding: "utf8",
          timeout: 25_000,
        },
        (falha, saida, erro) => {
          resolver({
            status: falha ? Number(falha.code ?? 1) : 0,
            tela: `${saida}${erro}`,
            pedidos: existsSync(pedidos) ? readFileSync(pedidos, "utf8").trim().split("\n") : [],
          });
        },
      );
    });

  /** O que vai ao Neon, com o registro deste caso e não o da cópia do repositório. */
  const noNeon = (...resto: string[]) => [PROJETO, NOME, "--registro", registro, ...resto];

  return { pasta, registro, rodar, noNeon };
}

/** O que `lerArgumentos` diz da linha, sem processo nenhum. */
const ler = (linha: string[] | string) =>
  lerArgumentos(typeof linha === "string" ? linha.split(" ") : linha, "pasta-da-prova");

describe.concurrent("com --local, nenhum caminho chama o CLI", () => {
  it.each([
    "--local --so-listar",
    "--local --so-listar --projeto projeto-sintetico-123",
    "--local --projeto projeto-sintetico-123 --parte suites",
    "--local --projeto= --parte suites",
    "--local --limpar --projeto projeto-sintetico-123",
    "--local --registro outro.json --parte suites",
  ])("recusa %s antes de qualquer coisa", (linha) => {
    expect(() => ler(linha)).toThrow(/Recusado: --local/);
  });

  it("e o comando inteiro recusa sem chamar o CLI", { timeout: 30_000 }, async () => {
    const { rodar } = montar();

    const { status, tela, pedidos } = await rodar(["--local", "--so-listar", PROJETO]);

    expect(tela).toMatch(/Recusado: --local/);
    expect(status).toBe(1);
    expect(pedidos).toEqual([]);
  });
});

describe.concurrent("número que não serve é recusado antes de preparar", () => {
  const linha = (opcao: string) => [PROJETO, NOME, "--parte=uso", "--pessoas=1", opcao];

  it.each([
    "--teto-cu=",
    "--teto-cu=0",
    "--teto-cu=-1",
    "--teto-cu=abc",
    "--teto-cu=5,5",
    "--teto-cu=Infinity",
    "--dias=abc",
    "--dias=0",
    "--ciclos=0",
    "--ciclos=1.5",
    "--espera-s=x",
    "--pessoas=-1",
    `--teto-cu=${"9".repeat(400)}`,
    "--teto-cu=9007199254740993",
    "--dias=9007199254740993",
    "--ciclos=99999999999999999999",
  ])("recusa %s, sem chamar o CLI", (opcao) => {
    const nome = opcao.slice(0, opcao.indexOf("="));

    expect(() => ler(linha(opcao))).toThrow(`Recusado: ${nome}`);
  });

  it("e o comando inteiro recusa sem chamar o CLI", { timeout: 30_000 }, async () => {
    const { rodar } = montar();

    const { status, tela, pedidos } = await rodar(linha("--dias=9007199254740993"));

    expect(tela).toContain("Recusado: --dias");
    expect(status).toBe(1);
    expect(pedidos).toEqual([]);
  });
});

describe.concurrent("o ensaio local não grava por cima de prova", () => {
  const noNeon = [PROJETO, NOME, "--parte", "sono"];

  it("só quem vai ao Neon tem a pasta da prova como padrão", () => {
    expect(ler("--local --parte sono").saida).toBeNull();
    expect(ler(noNeon).saida).toBe("pasta-da-prova");
    expect(ler("--local --parte sono --saida outra").saida).toBe("outra");
  });

  it("sem --saida, grava em pasta temporária nova e diz onde", { timeout: 30_000 }, async () => {
    const { pasta, rodar } = montar();

    // Sem Docker no PATH, o ensaio para na preparação, depois de dizer onde gravaria.
    const { tela } = await rodar(["--local", "--parte", "sono"]);

    expect(tela).toContain(`ensaio local: gravo em ${join(pasta, "pr-03-ensaio-")}`);
  });
});

/** Uma pasta de saída dentro da do caso, vazia ou com o arquivo dado. */
function pastaCom(pasta: string, nome: string, arquivo?: string) {
  const caminho = join(pasta, nome);
  mkdirSync(caminho, { recursive: true });
  if (arquivo) writeFileSync(join(caminho, arquivo), "antes");
  return caminho;
}

describe.concurrent("no Neon, o comando nunca grava por cima de resultado", () => {
  it.each(["suites.json", "suites-numeracao.json", "sono.json", "uso-10.json"])(
    "recusa a pasta que já tem %s, sem chamar o CLI",
    (arquivo) => {
      const { pasta, registro } = montar();
      const usada = pastaCom(pasta, "usada", arquivo);
      const conferir = () => recusarSaidaComResultado(usada, registro);

      expect(conferir).toThrow(/Recusado: .*já tem resultado.*outra pasta/);
      expect(conferir).toThrow(arquivo);
      expect(readFileSync(join(usada, arquivo), "utf8")).toBe("antes");
    },
  );

  it("o comando recusa a pasta usada antes do CLI", { timeout: 30_000 }, async () => {
    const { pasta, rodar, noNeon } = montar();
    const usada = pastaCom(pasta, "usada", "sono.json");

    const { status, tela, pedidos } = await rodar(noNeon("--parte=sono", "--saida", usada));

    expect(tela).toMatch(/Recusado: .*já tem resultado.*sono\.json.*outra pasta/);
    expect(status).toBe(1);
    expect(pedidos).toEqual([]);
    expect(readFileSync(join(usada, "sono.json"), "utf8")).toBe("antes");
  });

  it("recusa também a pasta padrão, que já tem as medidas", { timeout: 30_000 }, async () => {
    const { rodar, noNeon } = montar();

    const { tela, pedidos } = await rodar(noNeon("--parte=sono"));

    expect(tela).toMatch(/Recusado: .*já tem resultado/);
    expect(pedidos).toEqual([]);
  });

  it.each([
    ["que ainda não existe", (pasta: string) => join(pasta, "nova", "ensaio")],
    ["vazia", (pasta: string) => pastaCom(pasta, "vazia")],
    ["que só tem o registro de recuperação", (pasta: string) => pasta],
    ["que só tem texto", (pasta: string) => pastaCom(pasta, "so-texto", "relatorio.md")],
  ])("segue com a pasta %s", (_caso, saida) => {
    const { pasta, registro } = montar();

    expect(() => recusarSaidaComResultado(saida(pasta), registro)).not.toThrow();
  });

  it("e o comando inteiro, com pasta nova, chega ao CLI", { timeout: 30_000 }, async () => {
    const { pasta, rodar, noNeon } = montar();

    const { tela, pedidos } = await rodar(noNeon("--parte=sono", "--saida", join(pasta, "nova")));

    expect(tela).not.toContain("já tem resultado");
    expect(pedidos).not.toEqual([]);
  });

  it.each(["--limpar", "--so-listar"])(
    "%s não grava nada: não depende da pasta",
    { timeout: 30_000 },
    async (opcao) => {
      const { rodar, noNeon } = montar();

      const { status, pedidos } = await rodar(noNeon(opcao));

      expect(status).toBe(0);
      expect(pedidos).not.toEqual([]);
    },
  );
});

describe.concurrent("escrever no Neon pede o nome do projeto", () => {
  const casos = [
    ["rodar", "--parte=sono"],
    ["--limpar", "--limpar"],
  ] as const;

  it.each(casos)("recusa %s sem --nome-do-projeto, sem chamar o CLI", (_caso, opcao) => {
    expect(() => ler([PROJETO, opcao])).toThrow(/Recusado: .*--nome-do-projeto/);
  });

  it("o comando inteiro, sem o nome, não chama o CLI", { timeout: 30_000 }, async () => {
    const { registro, rodar } = montar();

    const { status, tela, pedidos } = await rodar([PROJETO, "--registro", registro, "--limpar"]);

    expect(tela).toMatch(/Recusado: .*--nome-do-projeto/);
    expect(status).toBe(1);
    expect(pedidos).toEqual([]);
  });

  it.each(casos)(
    "com o nome errado, %s só pergunta o nome",
    { timeout: 30_000 },
    async (_caso, opcao) => {
      const { pasta, registro, rodar } = montar();

      const { status, tela, pedidos } = await rodar([
        PROJETO,
        "--nome-do-projeto=outro",
        "--registro",
        registro,
        "--saida",
        join(pasta, "saida"),
        opcao,
      ]);

      expect(tela).toMatch(/Recusado: .*--nome-do-projeto/);
      expect(status).toBe(1);
      expect(pedidos).toEqual([expect.stringMatching(/^projects get projeto-sintetico-123 /)]);
    },
  );

  it("--so-listar não escreve, e não pede o nome", { timeout: 30_000 }, async () => {
    const { registro, rodar } = montar();

    const { status, pedidos } = await rodar([PROJETO, "--registro", registro, "--so-listar"]);

    expect(status).toBe(0);
    expect(pedidos).not.toEqual([]);
  });

  it("com --local, o nome é recusado", () => {
    expect(() => ler(["--local", NOME, "--parte=sono"])).toThrow(/Recusado: --local/);
  });

  it("--limpar com criação sem sinal sai com erro e manda rodar de novo", {
    timeout: 30_000,
  }, async () => {
    const { registro, rodar, noNeon } = montar();
    const agora = Date.now();
    const pendente = {
      projeto: "projeto-sintetico-123",
      nome: "pr-03-20261225-2100-beef",
      origem: "br-producao-sintetica",
      em: new Date(agora).toISOString(),
      expiraEm: new Date(agora + 3_600_000).toISOString(),
      processo: 999_999_999,
      ramos: [],
    };
    writeFileSync(registro, JSON.stringify({ formato: 1, criacoes: {}, pendentes: [pendente] }));

    const { status, tela } = await rodar(noNeon("--limpar"), { PR03_ESPERA_MS: "1" });

    expect(tela).toMatch(/pr-03-20261225-2100-beef.*--limpar/);
    expect(status).toBe(1);
  });
});

describe.concurrent("o ensaio local com --saida também não grava por cima", () => {
  const ensaio = ["--local", "--parte", "sono", "--saida"];

  it("recusa a pasta que já tem resultado, antes de preparar", { timeout: 30_000 }, async () => {
    const { pasta, rodar } = montar();
    const usada = pastaCom(pasta, "local-usada", "sono.json");

    const { status, tela, pedidos } = await rodar([...ensaio, usada]);

    expect(tela).toMatch(/Recusado: .*já tem resultado.*sono\.json.*outra pasta/);
    // Nem chega ao contêiner: sem Docker no PATH, a preparação apareceria na tela.
    expect(tela).not.toContain("docker");
    expect(status).toBe(1);
    expect(pedidos).toEqual([]);
    expect(readFileSync(join(usada, "sono.json"), "utf8")).toBe("antes");
  });

  it("recusa a pasta das provas", () => {
    const { registro } = montar();

    expect(() => recusarSaidaComResultado(PROVAS, registro)).toThrow(/já tem resultado/);
  });

  it("segue com uma pasta nova", { timeout: 30_000 }, async () => {
    const { pasta, rodar } = montar();
    const nova = join(pasta, "local-nova");

    const { tela } = await rodar([...ensaio, nova]);

    expect(tela).not.toContain("já tem resultado");
    expect(tela).toContain(`ensaio local: gravo em ${nova}`);
  });
});

/** A espera curta é só dos testes do comando inteiro, e só com o CLI de mentira. */
describe.concurrent("a variável da espera curta", () => {
  it("sem ela, vale a espera de sempre", () => {
    expect(lerEsperaDeTeste(undefined, false)).toBeNull();
    expect(lerEsperaDeTeste(undefined, true)).toBeNull();
    expect(lerEsperaDeTeste("10", false)).toBe(10);
  });

  it.each(["", "abc", "-1", "1.5", "10000"])("recusa o valor %o", (valor) => {
    expect(() => lerEsperaDeTeste(valor, false)).toThrow(/Recusado: PR03_ESPERA_MS/);
  });

  it("recusa com --local, que não tem CLI", () => {
    expect(() => lerEsperaDeTeste("1", true)).toThrow(/Recusado: PR03_ESPERA_MS/);
  });

  it.each(["--limpar", "--so-listar", "--parte=sono"])(
    "o comando a recusa com o CLI que não se diz de mentira, sem pedir nada ao Neon (%s)",
    { timeout: 30_000 },
    async (opcao) => {
      const { pasta, rodar, noNeon } = montar("9.23.0");
      const argumentos = noNeon(opcao, "--saida", join(pasta, "saida"));

      const { status, tela, pedidos } = await rodar(argumentos, { PR03_ESPERA_MS: "1" });

      expect(tela).toMatch(/Recusado: PR03_ESPERA_MS/);
      expect(status).toBe(1);
      expect(pedidos).toEqual([VERSAO]);
    },
  );

  it("o comando a recusa com --local, antes de preparar", { timeout: 30_000 }, async () => {
    const { rodar } = montar();

    const { status, tela, pedidos } = await rodar(["--local", "--parte", "sono"], {
      PR03_ESPERA_MS: "1",
    });

    expect(tela).toMatch(/Recusado: PR03_ESPERA_MS/);
    expect(tela).not.toContain("docker");
    expect(status).toBe(1);
    expect(pedidos).toEqual([]);
  });
});
