/**
 * Instalar, ligar sozinho e remover o app ligado ao ambiente de uso, em pastas de prova. Nada é
 * montado, o launchd não é chamado e o destino de quem usa o Mac não é tocado.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));

describe.skipIf(process.platform !== "darwin")("app ligado ao ambiente, no Mac", () => {
  let pasta: string;
  let ambiente: Record<string, string>;
  const em = (...partes: string[]) => join(pasta, ...partes);
  const rodar = (script: string, args: string[] = [], mais: Record<string, string> = {}) =>
    spawnSync("bash", [join(SCRIPTS, script), ...args], {
      encoding: "utf8",
      env: { ...process.env, ...ambiente, ...mais },
    });
  /** O que o instalador deixa, sem a montagem: o recibo, o app marcado, o atalho e o agente. */
  function instalado() {
    const app = em("Aplicativos", "OrganizacaoPessoal.app");
    mkdirSync(join(app, "Contents/Resources"), { recursive: true });
    writeFileSync(join(app, "Contents/Resources/recibo"), "valor-sintetico");
    mkdirSync(em("dados"), { recursive: true });
    const recibo = em("dados", "recibo.plist");
    execFileSync("plutil", ["-create", "xml1", recibo]);
    for (const [campo, valor] of Object.entries({
      tipo: "ambiente",
      valor: "valor-sintetico",
      app,
      identificador: "br.organizacaopessoal.mac.x000000000000",
    }))
      execFileSync("plutil", ["-insert", campo, "-string", valor, recibo]);
    writeFileSync(em("dados", "inicio.plist"), "agente sintético");
    writeFileSync(
      em("Aplicativos", "Ligar o serviço.command"),
      `#!/bin/bash\nexec /bin/bash ${em("dados", "ligar.sh")}\n`,
    );
    return app;
  }

  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), "instalacao-no-ambiente-"));
    mkdirSync(em("Aplicativos"));
    writeFileSync(em("Aplicativos", "outro.txt"), "de outra pessoa");
    ambiente = {
      DESTINO: em("Aplicativos"),
      DADOS: em("dados"),
      PASTA_DE_AGENTES: em("agentes"),
      AMBIENTE: "",
    };
  });
  afterEach(() => rmSync(pasta, { recursive: true, force: true }));

  it("não instala sem o ambiente, nem com o ambiente atrás do app", () => {
    expect(rodar("instalar-no-ambiente.sh").stderr).toContain("Diga em AMBIENTE=");
    // Um repositório que não tem o que o app tem: é o ambiente por atualizar.
    mkdirSync(em("velho", "infra", "uso"), { recursive: true });
    writeFileSync(em("velho", "infra", "uso", "comandos.ts"), "");
    const git = (...args: string[]) =>
      execFileSync("git", [
        "-C",
        em("velho"),
        "-c",
        "user.name=p",
        "-c",
        "user.email=p@p",
        ...args,
      ]);
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "velho");
    const recusa = rodar("instalar-no-ambiente.sh", [], { AMBIENTE: em("velho") });
    expect(recusa.status).toBe(1);
    expect(recusa.stderr).toContain("O ambiente está atrás deste app");
    expect(existsSync(em("dados"))).toBe(false);
  });

  it("liga sozinho só quando se pede; o remover orienta antes e leva só o que é desta instalação", () => {
    const app = instalado();
    const agente = em("agentes", "br.organizacaopessoal.mac.x000000000000.servico.plist");
    // Fora do destino de sempre, o identificador sai do caminho: o teste usa o mesmo cálculo.
    const proprio = execFileSync(
      "bash",
      ["-c", `. "${SCRIPTS}comum-ambiente.sh"; agente_instalado`],
      { encoding: "utf8", env: { ...process.env, ...ambiente } },
    ).trim();
    expect(proprio).not.toBe(agente);
    expect(rodar("inicio.sh", ["instalar"]).status).toBe(0);
    expect(readFileSync(proprio, "utf8")).toBe("agente sintético");

    // Sem dizer que saiu da conta, só a orientação: nada muda.
    const antes = rodar("remover-do-ambiente.sh");
    expect(antes.status).toBe(0);
    for (const frase of ["Sair da conta…", "Chaveiro", "lista de aparelhos", "--ja-sai"])
      expect(antes.stdout).toContain(frase);
    expect(existsSync(app)).toBe(true);

    const saida = rodar("remover-do-ambiente.sh", ["--ja-sai"]);
    expect(saida.stderr).toBe("");
    expect(saida.status).toBe(0);
    for (const caminho of [app, proprio, em("Aplicativos", "Ligar o serviço.command"), em("dados")])
      expect(existsSync(caminho), caminho).toBe(false);
    expect(readFileSync(em("Aplicativos", "outro.txt"), "utf8")).toBe("de outra pessoa");
  });

  it("não remove um app que o recibo não reconhece", () => {
    const app = instalado();
    writeFileSync(join(app, "Contents/Resources/recibo"), "de outra instalação");
    const saida = rodar("remover-do-ambiente.sh", ["--ja-sai"]);
    expect(saida.status).toBe(1);
    expect(saida.stderr).toContain("não bate com o recibo");
    expect(existsSync(app)).toBe(true);
  });

  /** Um executável de mentira, para o que o script procura no PATH. */
  function falso(pastaDele: string, nome: string, corpo = "exit 0") {
    mkdirSync(em(pastaDele), { recursive: true });
    writeFileSync(em(pastaDele, nome), `#!/bin/sh\n${corpo}\n`);
    chmodSync(em(pastaDele, nome), 0o755);
  }
  /** Uma função de comum-ambiente.sh, com o PATH pedido. */
  const funcao = (chamada: string, mais: Record<string, string> = {}) =>
    spawnSync("bash", ["-c", `. "${SCRIPTS}comum-ambiente.sh"; ${chamada}`], {
      encoding: "utf8",
      env: { ...process.env, ...ambiente, ...mais },
    });

  it("recusa rodar com sudo, nos três scripts", () => {
    falso("raiz", "id", "echo 0");
    for (const [script, args] of [
      ["instalar-no-ambiente.sh", []],
      ["inicio.sh", ["instalar"]],
      ["remover-do-ambiente.sh", ["--ja-sai"]],
    ] as const) {
      const saida = rodar(script, [...args], { PATH: `${em("raiz")}:${process.env.PATH}` });
      expect(saida.stderr, script).toContain("Rode sem sudo");
      expect(saida.status).toBe(1);
    }
  });

  it("liga o serviço com um PATH curto e pelo node, sem o pnpm instalar nada", () => {
    for (const nome of ["node", "pnpm"]) falso("brew", nome);
    falso("doca", "docker");
    const terminal = {
      PATH: `${em("temporaria-do-terminal")}:${em("doca")}:/usr/bin:/bin`,
      PASTA_DO_HOMEBREW: em("brew"),
    };
    const caminho = funcao("caminho_do_servico", terminal).stdout.trim();
    expect(caminho).toBe(`${em("brew")}:${em("doca")}:/usr/bin:/bin:/usr/sbin:/sbin`);
    expect(funcao(`escrever_ligar "${em("ligar.sh")}" /ambiente "${caminho}"`).status).toBe(0);
    const ligar = readFileSync(em("ligar.sh"), "utf8");
    expect(ligar).toContain("node infra/uso/comandos.ts subir\n");
    expect(ligar).not.toContain("pnpm");
    expect(ligar).not.toContain("temporaria-do-terminal");
    expect(ligar).toContain("Rode sem sudo");

    rmSync(em("brew", "pnpm"));
    const semPnpm = funcao("caminho_do_servico", terminal);
    expect(semPnpm.status).toBe(1);
    expect(semPnpm.stderr).toContain("O pnpm não está em");
  });

  it("confere a versão que o serviço responde, e não só a pasta", async () => {
    mkdirSync(em("ambiente"));
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", em("ambiente"), "-c", "user.name=p", "-c", "user.email=p@p", ...args],
        { encoding: "utf8" },
      ).trim();
    git("init", "-q");
    const commit = (texto: string) => {
      git("commit", "-q", "--allow-empty", "-m", texto);
      return git("rev-parse", "HEAD");
    };
    const [velho, doApp] = [commit("velho"), commit("do app")];
    let noAr = velho;
    const servico = createServer((_, resposta) => resposta.end(JSON.stringify({ versao: noAr })));
    await new Promise<void>((pronto) => servico.listen(0, "127.0.0.1", pronto));
    const { port } = servico.address() as { port: number };
    // Sem travar este processo: é ele que responde.
    const conferir = () =>
      new Promise<{ status: number | null; erro: string }>((pronto) => {
        const chamada = `exigir_versao_no_ar http://127.0.0.1:${port} ${doApp} "${em("ambiente")}"`;
        const filho = spawn("bash", ["-c", `. "${SCRIPTS}comum-ambiente.sh"; ${chamada}`], {
          env: { ...process.env, ...ambiente },
        });
        let erro = "";
        filho.stderr.on("data", (parte) => (erro += parte));
        filho.on("close", (status) => pronto({ status, erro }));
      });
    try {
      for (const antiga of [velho, "desconhecida"]) {
        noAr = antiga;
        const recusa = await conferir();
        expect(recusa.status, antiga).toBe(1);
        expect(recusa.erro).toContain("O serviço no ar é de antes deste app");
      }
      noAr = doApp;
      expect(await conferir()).toEqual({ status: 0, erro: "" });
    } finally {
      servico.close();
    }
  });
});
