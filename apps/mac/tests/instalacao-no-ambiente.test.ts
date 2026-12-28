/**
 * Instalar, ligar sozinho e remover o app ligado ao ambiente de uso, em pastas de prova. Nada é
 * montado, o launchd não é chamado e o destino de quem usa o Mac não é tocado.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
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
  function instalado(tipo = "ambiente") {
    const app = em("Aplicativos", "OrganizacaoPessoal.app");
    mkdirSync(join(app, "Contents/Resources"), { recursive: true });
    writeFileSync(join(app, "Contents/Resources/recibo"), "valor-sintetico");
    mkdirSync(em("dados"), { recursive: true });
    const recibo = em("dados", "recibo.plist");
    execFileSync("plutil", ["-create", "xml1", recibo]);
    for (const [campo, valor] of Object.entries({
      tipo,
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

  it("o publicado só aceita endereço https de fora, e um serviço que responda", () => {
    for (const endereco of [
      "http://servico.exemplo.invalid",
      "https://localhost:3227",
      "https://127.0.0.1",
      "https://LOCALHOST",
      "https://app.localhost",
      "https://0.0.0.0",
      "https://servico.exemplo.invalid/entrar",
    ]) {
      const recusa = rodar("instalar-publicado.sh", [endereco]);
      expect(recusa.status, endereco).toBe(1);
      expect(recusa.stderr, endereco).toContain("Diga o endereço do serviço publicado");
    }
    const mudo = rodar("instalar-publicado.sh", ["https://servico.exemplo.invalid"]);
    expect(mudo.status).toBe(1);
    expect(mudo.stderr).toContain("O serviço não respondeu");
    expect(existsSync(em("dados"))).toBe(false);
  });

  it("recusa o serviço publicado mais antigo que o app, e para quando não dá para comparar", async () => {
    mkdirSync(em("copia", "modules"), { recursive: true });
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", em("copia"), "-c", "user.name=p", "-c", "user.email=p@p", ...args],
        { encoding: "utf8" },
      ).trim();
    git("init", "-q");
    const commit = (arquivo: string) => {
      writeFileSync(em("copia", arquivo), arquivo);
      git("add", "-A");
      git("commit", "-q", "-m", arquivo);
      return git("rev-parse", "HEAD");
    };
    const velho = commit("inicio");
    const semMudarOServico = commit("so-documentacao");
    const doApp = commit("modules/campo-novo");
    let corpo: object = {};
    const servico = createServer((_, resposta) => resposta.end(JSON.stringify(corpo)));
    await new Promise<void>((pronto) => servico.listen(0, "127.0.0.1", pronto));
    const { port } = servico.address() as { port: number };
    // Uma publicação feita de uma fotografia sem histórico, com o serviço diferente.
    const semHistorico = git(
      "commit-tree",
      git("rev-parse", `${velho}^{tree}`),
      "-m",
      "fotografia",
    );
    const conferir = (commitDoApp: string, opcao = "") =>
      new Promise<{ status: number | null; saida: string }>((pronto) => {
        const chamada = `raiz="${em("copia")}"; exigir_servico_publicado http://127.0.0.1:${port} ${commitDoApp} ${opcao}`;
        const filho = spawn("bash", ["-c", `. "${SCRIPTS}comum-ambiente.sh"; ${chamada}`], {
          env: { ...process.env, ...ambiente },
        });
        let saida = "";
        filho.stdout.on("data", (parte) => (saida += parte));
        filho.stderr.on("data", (parte) => (saida += parte));
        filho.on("close", (status) => pronto({ status, saida }));
      });
    try {
      corpo = { servico: "ok", versao: semMudarOServico };
      const antigo = await conferir(doApp);
      expect(antigo.status).toBe(1);
      expect(antigo.saida).toContain("O serviço publicado é de antes deste app");
      // Sem nada do serviço entre os dois, a versão anterior serve.
      corpo = { servico: "ok", versao: velho };
      expect(await conferir(semMudarOServico)).toEqual({ status: 0, saida: "" });
      corpo = { servico: "ok", versao: doApp };
      expect(await conferir(doApp)).toEqual({ status: 0, saida: "" });
      for (const versao of ["desconhecida", semHistorico, "0123456789ab"]) {
        corpo = { servico: "ok", versao };
        const semSaber = await conferir(doApp);
        expect(semSaber.status, versao).toBe(1);
        expect(semSaber.saida).toContain("--sem-conferir-versao");
        const aPedido = await conferir(doApp, "--sem-conferir-versao");
        expect(aPedido.status, versao).toBe(0);
        expect(aPedido.saida).toContain("Seguindo sem conferir a versão");
      }
      corpo = { outra: "coisa" };
      expect((await conferir(doApp)).saida).toContain("não é este serviço");
    } finally {
      servico.close();
    }
  });

  /**
   * Uma cópia só com os scripts, em que a montagem, o serviço, o Chaveiro e o pgrep são de
   * mentira: o instalador roda inteiro sem montar nada.
   */
  function instaladorDeProva() {
    const scripts = em("copia", "apps", "mac", "scripts");
    mkdirSync(scripts, { recursive: true });
    mkdirSync(em("copia", "node_modules"));
    for (const nome of ["instalar-publicado.sh", "comum.sh", "comum-ambiente.sh"])
      copyFileSync(join(SCRIPTS, nome), join(scripts, nome));
    copyFileSync(join(SCRIPTS, "..", "identidade.json"), join(scripts, "..", "identidade.json"));
    writeFileSync(
      join(scripts, "construir.sh"),
      `while [ $# -gt 1 ]; do case "$1" in
  --destino) d="$2" ;; --recibo) r="$2" ;; --servico) s="$2" ;;
esac; shift 2; done
mkdir -p "$d/OrganizacaoPessoal.app/Contents/Resources"
printf '%s' "$r" >"$d/OrganizacaoPessoal.app/Contents/Resources/recibo"
printf '{"api":"%s"}' "$s" >"$d/OrganizacaoPessoal.app/Contents/Resources/servico.json"
`,
    );
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", em("copia"), "-c", "user.name=p", "-c", "user.email=p@p", ...args],
        { encoding: "utf8" },
      ).trim();
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "do app");
    falso("falsos", "curl", `printf '{"servico":"ok","versao":"%s"}' "$NO_AR"`);
    falso(
      "falsos",
      "mv",
      'case "$1" in */.OrganizacaoPessoal.novo) [ -z "$FALHAR_A_TROCA" ] || exit 1 ;; esac\nexec /bin/mv "$@"',
    );
    // Aberto só a partir da conferência de número ABRIR_NA_VEZ.
    falso(
      "falsos",
      "pgrep",
      `n=$(($(cat "${em("vezes")}" 2>/dev/null) + 1)); echo "$n" >"${em("vezes")}"
[ -n "$ABRIR_NA_VEZ" ] && [ "$n" -ge "$ABRIR_NA_VEZ" ]`,
    );
    falso("falsos", "security", '[ "$*" = "find-generic-password -s $ENTRADA -a sessao" ]');
    return (args: string[], mais: Record<string, string> = {}) =>
      spawnSync("bash", [join(scripts, "instalar-publicado.sh"), ...args], {
        encoding: "utf8",
        env: {
          ...process.env,
          ...ambiente,
          PATH: `${em("falsos")}:${process.env.PATH}`,
          NO_AR: git("rev-parse", "HEAD"),
          ...mais,
        },
      });
  }
  const servicoInstalado = (app: string) => join(app, "Contents/Resources/servico.json");
  const doRecibo = (campo: string) =>
    execFileSync("plutil", ["-extract", campo, "raw", "-o", "-", em("dados", "recibo.plist")], {
      encoding: "utf8",
    }).trim();

  it("avisa antes de montar que nada passa entre serviços e escreve o endereço em minúsculas", () => {
    const publicar = instaladorDeProva();
    const saida = publicar(["https://SERVICO.Exemplo.invalid"]);
    expect(saida.stderr).toBe("");
    expect(saida.status).toBe(0);
    const aviso = saida.stdout.indexOf("Nada passa de um serviço para o outro");
    expect(aviso).toBeGreaterThanOrEqual(0);
    expect(aviso).toBeLessThan(saida.stdout.indexOf("Passo: montar o app."));
    const app = em("Aplicativos", "OrganizacaoPessoal.app");
    expect(readFileSync(servicoInstalado(app), "utf8")).toContain(
      "https://servico.exemplo.invalid",
    );
    expect(doRecibo("servico")).toBe("https://servico.exemplo.invalid");
  });

  it("se a troca falha ou o app é aberto no meio, fica o app anterior com o recibo dele", () => {
    const publicar = instaladorDeProva();
    const app = instalado();
    for (const [caso, mensagem] of [
      [{ FALHAR_A_TROCA: "1" }, "voltou o que havia antes"],
      [{ ABRIR_NA_VEZ: "2" }, "Feche o app antes"],
    ] as const) {
      rmSync(em("vezes"), { force: true });
      const saida = publicar(["https://servico.exemplo.invalid"], caso);
      expect(saida.status, mensagem).not.toBe(0);
      expect(saida.stderr).toContain(mensagem);
      expect(existsSync(join(app, "Contents/Resources/recibo")), mensagem).toBe(true);
      expect(existsSync(servicoInstalado(app)), mensagem).toBe(false);
      expect(doRecibo("tipo"), mensagem).toBe("ambiente");
      for (const resto of [".OrganizacaoPessoal.novo", ".OrganizacaoPessoal.anterior"])
        expect(existsSync(em("Aplicativos", resto)), resto).toBe(false);
    }
  });

  it("o atalho do serviço deste Mac fica até a primeira entrada no publicado", () => {
    const publicar = instaladorDeProva();
    instalado();
    writeFileSync(em("dados", "ligar.sh"), "ligar sintético");
    const atalho = em("Aplicativos", "Ligar o serviço.command");
    const id = funcao("identificador_do_app").stdout.trim();
    // O mesmo nome que o DadosDoServico dá ao acesso deste endereço.
    const ENTRADA = `${id}.sessao.6c29eeae0a2aded2`;

    expect(publicar(["https://servico.exemplo.invalid"]).status).toBe(0);
    expect(existsSync(atalho)).toBe(true);
    expect(existsSync(em("dados", "ligar.sh"))).toBe(true);
    const cedo = publicar(["--entrei"]);
    expect(cedo.status).toBe(1);
    expect(cedo.stderr).toContain("Ainda não há entrada");
    expect(existsSync(atalho)).toBe(true);

    expect(publicar(["--entrei"], { ENTRADA }).status).toBe(0);
    expect(existsSync(atalho)).toBe(false);
    expect(existsSync(em("dados", "ligar.sh"))).toBe(false);
  });

  it("o app do publicado sai pelo mesmo remover, e não há o que ligar no início", () => {
    const app = instalado("publicado");
    const inicio = rodar("inicio.sh", ["instalar"]);
    expect(inicio.status).toBe(1);
    expect(inicio.stderr).toContain("serviço publicado");
    expect(rodar("remover-do-ambiente.sh", ["--ja-sai"]).status).toBe(0);
    expect(existsSync(app)).toBe(false);
  });
});
