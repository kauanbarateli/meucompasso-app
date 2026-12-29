import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  comandoDoGoogle,
  lerChavesDoGoogle,
  perguntarNoTerminal,
  retornosDoGoogle,
} from "../google.ts";
import {
  ambienteDaCompilacao,
  ambienteDoAgendador,
  ambienteDoServico,
  anotarGoogle,
  ORIGEM,
} from "../regras.ts";

const COMANDOS = fileURLToPath(new URL("../comandos.ts", import.meta.url));
const CLIENTE = "123456789012-sintetico.apps.googleusercontent.com";
const SEGREDO = "segredo-falso-de-teste";

const nova = () => join(mkdtempSync(join(tmpdir(), "uso-google-")), "pasta");

/** O comando com as respostas já dadas, guardando o que perguntou e o que disse. */
async function rodar(
  pasta: string,
  respostas: (string | null)[],
  { argumentos = [] as string[], terminal = true } = {},
) {
  const perguntas: { pergunta: string; escondido: boolean }[] = [];
  const ditas: string[] = [];
  const restantes = [...respostas];
  let erro = "";
  let mudou = false;
  try {
    mudou = await comandoDoGoogle({
      pasta,
      origem: ORIGEM,
      argumentos,
      terminal,
      async perguntar(pergunta, escondido) {
        perguntas.push({ pergunta, escondido });
        // Sem resposta preparada, é um Enter: o "não" das opções. `null` é desistência.
        return restantes.length > 0 ? (restantes.shift() as string | null) : "";
      },
      dizer: (frase) => ditas.push(frase),
    });
  } catch (recusa) {
    erro = (recusa as Error).message;
  }
  return { perguntas, ditas, erro, mudou, tudo: [...ditas, erro].join("\n") };
}

const guardadas = async () => {
  const pasta = nova();
  await rodar(pasta, [CLIENTE, SEGREDO]);
  return pasta;
};

describe("uso:google", () => {
  it("grava os dois só para o dono, esconde o segredo e não repete nenhum dos dois", async () => {
    const pasta = nova();
    const feito = await rodar(pasta, [CLIENTE, SEGREDO]);

    expect(feito).toMatchObject({ mudou: true, erro: "" });
    expect(feito.perguntas.map(({ escondido }) => escondido)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(lerChavesDoGoogle(pasta)).toEqual({ cliente: CLIENTE, segredo: SEGREDO, ligar: [] });
    expect(statSync(join(pasta, "google.json")).mode & 0o777).toBe(0o600);
    expect(existsSync(join(pasta, "google.json.novo"))).toBe(false);
    expect(feito.tudo).not.toContain(SEGREDO);
    expect(feito.tudo).not.toContain(CLIENTE);
    expect(feito.ditas).toEqual(expect.arrayContaining(retornosDoGoogle(ORIGEM)));
  });

  it("a escrita na agenda só liga com um sim, e diz o escopo que falta no Google", async () => {
    const terminal = { PATH: "/bin", GOOGLE_AGENDA_ESCRITA: "sim" };
    const nao = await guardadas();
    expect(ambienteDoServico(nao, terminal)).not.toHaveProperty("GOOGLE_AGENDA_ESCRITA");

    const sim = nova();
    const feito = await rodar(sim, [CLIENTE, SEGREDO, "s"]);
    expect(ambienteDoServico(sim, {})).toMatchObject({ GOOGLE_AGENDA_ESCRITA: "sim" });
    expect(feito.ditas).toContain("https://www.googleapis.com/auth/calendar.events.owned");
  });

  it("o envio pelo Gmail só é perguntado a quem ligou a leitura", async () => {
    const semLer = await rodar(nova(), [CLIENTE, SEGREDO, "", "n", "s"]);
    expect(semLer.perguntas.map(({ pergunta }) => pergunta).join()).not.toContain("Enviar");

    const pasta = nova();
    await rodar(pasta, [CLIENTE, SEGREDO, "", "s", "s"]);
    expect(ambienteDoServico(pasta, {})).toMatchObject({
      GOOGLE_GMAIL_LEITURA: "sim",
      GOOGLE_GMAIL_ENVIO: "sim",
    });
  });

  it("o arquivo da pasta não põe variável fora da lista no serviço", () => {
    const pasta = nova();
    mkdirSync(pasta, { recursive: true });
    writeFileSync(
      join(pasta, "google.json"),
      JSON.stringify({ cliente: CLIENTE, segredo: SEGREDO, ligar: ["NODE_OPTIONS"] }),
    );

    expect(ambienteDoServico(pasta, {})).not.toHaveProperty("NODE_OPTIONS");
  });

  it("diz os endereços de retorno como o serviço os usa", () => {
    expect(retornosDoGoogle("http://localhost:3227")).toEqual([
      "http://localhost:3227/api/conexoes/google/retorno",
      "http://localhost:3227/api/conexoes/google/seletor/retorno",
    ]);
  });

  it.each([
    ["ID de outra coisa", ["outra-coisa", SEGREDO]],
    ["segredo com espaço", [CLIENTE, "segredo falso com espaço"]],
    ["segredo cortado", [CLIENTE, "xq7z"]],
    ["desistência no segredo", [CLIENTE, null]],
  ])("não grava nada com %s, e não repete o digitado", async (_caso, respostas) => {
    const pasta = nova();
    const feito = await rodar(pasta, respostas);

    expect(feito.mudou).toBe(false);
    expect(feito.erro).not.toBe("");
    for (const resposta of respostas) if (resposta) expect(feito.tudo).not.toContain(resposta);
    expect(lerChavesDoGoogle(pasta)).toBeNull();
  });

  it.each([
    ["o segredo no lugar do ID", "segredo-falso-de-teste"],
    ["os dois na mesma linha", `${CLIENTE} segredo-falso-de-teste`],
  ])("avisa que o segredo ficou na tela com %s", async (_caso, digitado) => {
    const feito = await rodar(nova(), [digitado]);

    expect(feito.erro).toContain("ficou na tela. Limpe a janela.");
    expect(feito.tudo).not.toContain(SEGREDO);
  });

  it("recusa a chave por argumento sem perguntar nem repetir", async () => {
    const pasta = nova();
    const feito = await rodar(pasta, [], { argumentos: [SEGREDO] });

    expect(feito.erro).toContain("histórico");
    expect(feito.tudo).not.toContain(SEGREDO);
    expect(feito.perguntas).toEqual([]);
  });

  it("sem terminal, não lê chave de lugar nenhum", async () => {
    const feito = await rodar(nova(), [CLIENTE, SEGREDO], { terminal: false });

    expect(feito.erro).toContain("terminal");
    expect(feito.perguntas).toEqual([]);
  });

  it("--remover avisa do acesso que fica no Google antes de apagar, e espera o sim", async () => {
    const pasta = await guardadas();
    const nao = await rodar(pasta, [""], { argumentos: ["--remover"] });

    expect(nao.mudou).toBe(false);
    expect(nao.tudo).toContain("myaccount.google.com/permissions");
    expect(lerChavesDoGoogle(pasta)).not.toBeNull();

    const sim = await rodar(pasta, ["s"], { argumentos: ["--remover"] });
    expect(sim.mudou).toBe(true);
    expect(lerChavesDoGoogle(pasta)).toBeNull();
    expect((await rodar(pasta, [], { argumentos: ["--remover"] })).mudou).toBe(false);
  });

  it("--remover sem terminal não apaga", async () => {
    const pasta = await guardadas();
    const feito = await rodar(pasta, ["s"], { argumentos: ["--remover"], terminal: false });

    expect(feito.erro).toContain("confirmação");
    expect(lerChavesDoGoogle(pasta)).not.toBeNull();
  });

  it("--remover apaga a sobra de um comando cortado, haja ou não chaves guardadas", async () => {
    const pasta = nova();
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, "google.json.novo"), SEGREDO);

    await rodar(pasta, [], { argumentos: ["--remover"] });

    expect(existsSync(join(pasta, "google.json.novo"))).toBe(false);
  });

  it("arquivo estragado para com uma frase que não leva o conteúdo dele", () => {
    const pasta = nova();
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, "google.json"), `{"cliente":"${CLIENTE}","segredo":"${SEGREDO}`);

    let frase = "";
    try {
      lerChavesDoGoogle(pasta);
    } catch (erro) {
      frase = String(erro);
    }

    expect(frase).toContain("--remover");
    expect(frase).not.toContain(SEGREDO);
  });

  it("o serviço recebe as chaves da pasta, e não as do terminal", async () => {
    const terminal = { PATH: "/bin", GOOGLE_CLIENT_ID: "de-fora", GOOGLE_CLIENT_SECRET: "x" };

    expect(ambienteDoServico(nova(), terminal)).not.toHaveProperty("GOOGLE_CLIENT_SECRET");
    expect(ambienteDoServico(await guardadas(), terminal)).toMatchObject({
      GOOGLE_CLIENT_ID: CLIENTE,
      GOOGLE_CLIENT_SECRET: SEGREDO,
    });
  });

  it("o agendador não recebe as chaves", async () => {
    const texto = JSON.stringify(ambienteDoAgendador(await guardadas()));

    expect(texto).not.toContain(SEGREDO);
    expect(texto).not.toContain(CLIENTE);
  });

  it("compilação anterior ao comando sobe no simulado", async () => {
    const pasta = await guardadas();
    const compilacao = mkdtempSync(join(tmpdir(), "compilacao-"));

    expect(ambienteDaCompilacao(pasta, compilacao)).not.toHaveProperty("GOOGLE_CLIENT_SECRET");
    anotarGoogle(compilacao);
    expect(ambienteDaCompilacao(pasta, compilacao)).toMatchObject({
      GOOGLE_CLIENT_SECRET: SEGREDO,
    });
  });

  it("o terminal não mostra o que é colado escondido, e mostra o resto", async () => {
    for (const [escondido, aparece] of [
      [true, false],
      [false, true],
    ] as const) {
      const entrada = new PassThrough();
      const saida = new PassThrough();
      let visto = "";
      saida.on("data", (parte) => {
        visto += parte;
      });
      const resposta = perguntarNoTerminal("Cole aqui: ", escondido, entrada, saida);
      entrada.write(`${SEGREDO}\r`);

      expect(await resposta).toBe(SEGREDO);
      expect(visto).toContain("Cole aqui: ");
      expect(visto.includes(SEGREDO)).toBe(aparece);
    }
  });

  it("o que foi colado junto, depois do primeiro Enter, não aparece na tela", async () => {
    const entrada = new PassThrough();
    const saida = new PassThrough();
    let visto = "";
    saida.on("data", (parte) => {
      visto += parte;
    });
    const resposta = perguntarNoTerminal("ID: ", false, entrada, saida);
    entrada.write(`${CLIENTE}\r${SEGREDO}\r`);

    expect(await resposta).toBe(CLIENTE);
    expect(visto).toContain(CLIENTE);
    expect(visto).not.toContain(SEGREDO);
  });

  it("Ctrl-C no terminal é desistência", async () => {
    const entrada = new PassThrough();
    const resposta = perguntarNoTerminal("Cole aqui: ", true, entrada, new PassThrough());
    entrada.write("\u0003");

    expect(await resposta).toBeNull();
  });

  // Sem o serviço no ar, o comando não chega ao Docker.
  it("pela linha de comando, não repete o segredo e não apaga sem terminal", async () => {
    const pasta = await guardadas();
    const chamar = (...argumentos: string[]) =>
      spawnSync(process.execPath, [COMANDOS, "google", ...argumentos], {
        env: { ...process.env, USO_PROVA: "1", USO_PASTA: pasta },
        encoding: "utf8",
      });

    const recusado = chamar(SEGREDO);
    expect(recusado.status).toBe(1);
    expect(recusado.stdout + recusado.stderr).not.toContain(SEGREDO);
    expect(readFileSync(join(pasta, "google.json"), "utf8")).toContain(SEGREDO);

    const semTerminal = chamar("--remover");
    expect(semTerminal.status).toBe(1);
    expect(semTerminal.stderr).toContain("confirmação");
    expect(semTerminal.stdout + semTerminal.stderr).not.toContain(SEGREDO);
    expect(existsSync(join(pasta, "google.json"))).toBe(true);
  });
});
