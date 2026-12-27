/**
 * Instalar, ligar sozinho e remover o app ligado ao ambiente de uso, em pastas de prova. Nada é
 * montado, o launchd não é chamado e o destino de quem usa o Mac não é tocado.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

  it("liga sozinho só quando se pede, e o remover leva só o que é desta instalação", () => {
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

    const saida = rodar("remover-do-ambiente.sh");
    expect(saida.stderr).toBe("");
    expect(saida.status).toBe(0);
    for (const caminho of [app, proprio, em("Aplicativos", "Ligar o serviço.command"), em("dados")])
      expect(existsSync(caminho), caminho).toBe(false);
    expect(readFileSync(em("Aplicativos", "outro.txt"), "utf8")).toBe("de outra pessoa");
  });

  it("não remove um app que o recibo não reconhece", () => {
    const app = instalado();
    writeFileSync(join(app, "Contents/Resources/recibo"), "de outra instalação");
    const saida = rodar("remover-do-ambiente.sh");
    expect(saida.status).toBe(1);
    expect(saida.stderr).toContain("não bate com o recibo");
    expect(existsSync(app)).toBe(true);
  });
});
