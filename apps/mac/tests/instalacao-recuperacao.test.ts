/** Atualização que falha depois de migrar, sinais e o serviço que fica. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  ambiente,
  BANCO_DO_SERVICO,
  bancoDoServico,
  chamadas,
  comMigracaoNova,
  comTarefas,
  conferencias,
  copias,
  cortarNaTroca,
  dados,
  destino,
  falharNaTroca,
  falhou,
  filhos,
  instalacaoDeMentira,
  instalada,
  interromper,
  ler,
  migracaoNova,
  migradaEFalha,
  noAr,
  noRecibo,
  pasta,
  processoQualquer,
  provocar,
  quatroVersoes,
  restauracoes,
  retrato,
  rodar,
  script,
  semPortas,
  travas,
  vivo,
  vivos,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it("migrado e com falha depois: só diz que voltou depois de ler e gravar pela anterior", () => {
    const antes = migradaEFalha();
    writeFileSync(join(pasta, "chamadas"), "");

    const saida = rodar("instalar.sh", semPortas);

    falhou(saida, antes, /ao trocar o app/, /^A versão anterior voltou ao ar\.$/);
    expect(saida.stderr).toContain("conferi que a versão anterior lê e grava");
    // Uma da versão nova, antes da troca, e uma da anterior, na volta.
    expect(conferencias()).toEqual([
      expect.stringMatching(/--gravar$/),
      expect.stringMatching(/--gravar$/),
    ]);
    // Cada uma numa cópia do banco, que sai depois: nada do que a conferência grava fica.
    const pedidos = chamadas().filter((c) => /copiar-para-prova|fim-da-prova|--gravar$/.test(c));
    expect(pedidos.map((c) => c.split(" ").at(-1))).toEqual([
      "copiar-para-prova",
      "--gravar",
      "fim-da-prova",
      "copiar-para-prova",
      "--gravar",
      "fim-da-prova",
    ]);
    expect(restauracoes()).toEqual([]);
  });
  it("se a anterior não funciona no banco migrado, restaura a cópia de antes, com o app parado", () => {
    migradaEFalha();
    migracaoNova();
    provocar("quebra");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(restauracoes()).toEqual([
      expect.stringContaining(join(dados, "copias", copias()[0] ?? "-")),
    ]);
    expect(saida.stderr).toContain("voltou à cópia feita antes de migrar");
    expect(saida.stderr).toContain("A versão anterior voltou ao ar.");
    expect(noAr(noRecibo("processo"))).toBe(true);
    // Restaurou antes de religar a anterior no banco de verdade, e não depois.
    const tudo = chamadas();
    const restaurou = tudo.findIndex((c) => c.includes("app-de-teste.ts restaurar "));
    expect(tudo.slice(restaurou).filter((c) => c.endsWith("server.js")).length).toBeGreaterThan(0);
  });
  it("se a restauração também falhar, diz a verdade e mostra o comando", () => {
    migradaEFalha();
    migracaoNova();
    provocar("quebra");
    provocar("falha-restauracao");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).not.toContain("Nada foi perdido");
    expect(saida.stderr).not.toContain("voltou ao ar");
    expect(saida.stderr).toContain("FALHOU");
    expect(saida.stderr).toMatch(
      /docker exec -i app-de-teste-\w+-banco-1 pg_restore .*--clean --if-exists --create .*\.dump"/,
    );
    // O diário fica: a atualização não terminou nem voltou.
    expect(existsSync(join(dados, "troca.plist"))).toBe(true);
  });
  it("nunca diz que nada foi perdido sem ter conferido", () => {
    instalada();
    falharNaTroca();
    provocar("falha-conferencia", "9");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).not.toContain("Nada foi perdido");
    expect(restauracoes()).toEqual([]);
  });
  it("nenhuma cópia sai enquanto a atualização não termina bem, e a repetida não cria outra", () => {
    instalada();
    comMigracaoNova();
    falharNaTroca();
    for (const conteudo of ["um ", "um ", "dois ", "dois ", "três "]) {
      provocar("banco", conteudo);
      expect(rodar("instalar.sh", semPortas).status).not.toBe(0);
    }

    expect(copias()).toHaveLength(3);
    rmSync(join(pasta, "bin/mv"));
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    expect(copias()).toHaveLength(2);
  });
  it("a porta real só abre depois do recibo, e a versão nova é provada no banco já migrado", () => {
    instalada();
    migracaoNova();
    writeFileSync(join(pasta, "subidas"), "");
    writeFileSync(join(pasta, "chamadas"), "");

    expect(rodar("instalar.sh", { ...semPortas, PORTA: "3995" }).status).toBe(0);

    // Quando o serviço sobe na porta de verdade, o recibo já diz a versão e a porta novas.
    const naReal = ler(join(pasta, "subidas")).filter((linha) => linha.startsWith("3995 "));
    expect(naReal.map((linha) => linha.split(" ").slice(2))).toEqual([
      [noRecibo("versao"), "3995"],
    ]);
    const feitas = chamadas();
    const migrou = feitas.findIndex((c) => c.endsWith("app-de-teste.ts atualizar"));
    expect(migrou).toBeGreaterThan(-1);
    expect(feitas.findIndex((c) => c.endsWith("--gravar"))).toBeGreaterThan(migrou);
  });
  it("a versão nova que não entra nunca chega à porta real, e nada do que se grava se perde", () => {
    const antes = instalada();
    comTarefas();
    migracaoNova();
    provocar("nova-nao-entra");
    provocar("quebra");
    writeFileSync(join(pasta, "subidas"), "");

    const saida = rodar("instalar.sh", { ...semPortas, PORTA: "3995" });

    expect(saida.status).not.toBe(0);
    expect(ler(join(pasta, "subidas")).filter((linha) => linha.startsWith("3995 "))).toEqual([]);
    expect(saida.stderr).toContain("A versão anterior voltou ao ar.");
    quatroVersoes();
    expect(noRecibo("versao")).toBe(antes.versao);
  });
  it("a porta real que não sobe não desfaz nada: fica a versão nova, com o motivo e o abrir.sh", () => {
    const antes = instalada();
    comTarefas();
    migracaoNova();
    provocar("quebra");
    provocar("porta-real-falha");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("A versão nova está instalada");
    expect(saida.stderr).toContain("O serviço não subiu");
    expect(saida.stderr).toContain("abrir.sh");
    expect(restauracoes()).toEqual([]);
    expect(noRecibo("versao")).not.toBe(antes.versao);
    expect(existsSync(join(dados, "troca.plist"))).toBe(false);
    rmSync(join(pasta, "porta-real-falha"));
    expect(rodar("abrir.sh").status).toBe(0);
    quatroVersoes();
  });
  it("o diário guarda a cópia antes de migrar e só sai depois de restaurar", () => {
    instalada();
    migracaoNova();
    provocar("quebra");
    falharNaTroca();

    expect(rodar("instalar.sh", semPortas).status).not.toBe(0);

    expect(chamadas()).toContain(
      `diário na migração: ${join(dados, "copias", copias()[0] ?? "-")}`,
    );
    expect(chamadas()).toContain("restaurou com o diário");
    expect(existsSync(join(dados, "troca.plist"))).toBe(false);
  });
  it("com a migração começada, abrir.sh não liga nada e manda terminar com instalar.sh", () => {
    instalada();
    comTarefas();
    migracaoNova();
    cortarNaTroca();
    expect(rodar("instalar.sh", semPortas).signal).toBe("SIGKILL");
    rmSync(join(pasta, "bin/mv"));
    writeFileSync(join(pasta, "subidas"), "");
    writeFileSync(join(pasta, "chamadas"), "");

    const saida = rodar("abrir.sh");

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("A atualização parou no meio");
    expect(saida.stderr).toContain("instalar.sh");
    expect(`${saida.stdout}${saida.stderr}`).not.toMatch(/volt/);
    expect(ler(join(pasta, "subidas"))).toEqual([""]);
    expect(chamadas().filter((c) => c.startsWith("open"))).toEqual([]);
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    quatroVersoes();
  });
  it("cortada sem migração, abrir.sh desfaz a troca e liga a anterior", () => {
    const antes = instalada();
    comTarefas();
    cortarNaTroca();
    expect(rodar("instalar.sh", semPortas).signal).toBe("SIGKILL");
    rmSync(join(pasta, "bin/mv"));

    const saida = rodar("abrir.sh");

    expect(saida.status, saida.stderr).toBe(0);
    quatroVersoes();
    expect(noRecibo("versao")).toBe(antes.versao);
  });
  it("terminar uma atualização cortada usa a cópia de antes dela, e não outra do banco migrado", () => {
    const antes = instalada();
    comTarefas();
    migracaoNova();
    provocar("quebra");
    cortarNaTroca();
    expect(rodar("instalar.sh", semPortas).signal).toBe("SIGKILL");
    const feitas = copias();
    rmSync(join(pasta, "bin/mv"));
    provocar("nova-nao-entra");
    writeFileSync(join(pasta, "chamadas"), "");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(copias()).toEqual(feitas);
    expect(restauracoes()).toEqual([expect.stringContaining(feitas[0] ?? "-")]);
    quatroVersoes();
    expect(noRecibo("versao")).toBe(antes.versao);
  });
  it("Ctrl-C no abrir.sh enquanto o serviço sobe não deixa processo que ninguém reconhece", async () => {
    const { processo } = instalada();
    process.kill(Number(processo), "SIGKILL");
    provocar("mudo");
    const filho = spawn("/bin/bash", [script("abrir.sh")], { env: ambiente(), detached: true });
    // O processo entra no recibo assim que nasce, sem ter respondido.
    await vi.waitFor(() => expect(noRecibo("processo")).not.toBe(processo), { timeout: 5000 });
    const nascido = noRecibo("processo");

    process.kill(-(filho.pid ?? 0), "SIGINT");
    await new Promise((pronto) => filho.on("close", pronto));

    expect(noAr(nascido)).toBe(true);
    rmSync(join(pasta, "mudo"));
    const saida = rodar("abrir.sh");
    expect(saida.status, saida.stderr).toBe(0);
    expect(noAr(nascido)).toBe(false);
    expect(vivos()).toEqual([noRecibo("processo")]);
  });
  it("um serviço da versão instalada que o recibo não conhece sai antes de outro subir", () => {
    instalada();
    execFileSync("/usr/bin/plutil", [
      "-replace",
      "processo",
      "-string",
      "",
      join(dados, "recibo.plist"),
    ]);

    const saida = rodar("abrir.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(vivos()).toEqual([noRecibo("processo")]);
  });
  it.each(["instalar.sh", "abrir.sh", "remover.sh"])(
    "%s não roda enquanto outra operação desta instalação está viva",
    (nome) => {
      instalada();
      const { processo, inicio } = processoQualquer();
      writeFileSync(`${dados}.trava`, `${processo} ${inicio}\n`);
      const antes = [retrato(destino), retrato(dados)];

      const saida = rodar(nome);

      expect(saida.stderr).toContain(
        `Outra operação nesta instalação está rodando, no processo ${processo}`,
      );
      expect(saida.status).not.toBe(0);
      expect([retrato(destino), retrato(dados)]).toEqual(antes);
      // O número agora é de outro: o dono morreu, e a trava é de quem chegar.
      writeFileSync(`${dados}.trava`, `${processo} Mon Jan  1 00:00:00 2024\n`);
      const depois = rodar(nome);
      expect(depois.status, depois.stderr).toBe(0);
      // E se solta quando a operação termina.
      expect(readFileSync(`${dados}.trava`, "utf8")).toBe("");
    },
  );
  it("avisado, o processo que virou outro comando não leva KILL", { timeout: 60_000 }, async () => {
    const marca = join(pasta, "pronto");
    const filho = spawn("/bin/sh", [
      "-c",
      `trap 'exec /bin/sleep 61' TERM; : >"${marca}"; while :; do /bin/sleep 0.1; done`,
    ]);
    filhos.push(filho);
    await vi.waitFor(() => expect(existsSync(marca)).toBe(true));

    const saida = spawnSync(
      "/bin/bash",
      ["-c", 'set -eu; . "$1"; encerrar "$2"', "_", script("comum.sh"), String(filho.pid)],
      { encoding: "utf8", env: ambiente(), timeout: 30_000 },
    );

    expect(saida.status, saida.stderr).toBe(0);
    expect(vivo(filho)).toBe(true);
  });
  /** Uma atualização cortada depois de migrar, que a próxima execução vai terminar. */
  function cortadaDepoisDeMigrar() {
    instalada();
    comTarefas();
    migracaoNova();
    const prova = { vez: 1, comando: 'passo "conferir a versão nova" conferir_em_prova "$nova"' };
    expect(interromper("KILL", prova, "parar o serviço anterior", "3991").interrompeu).toBe(true);
  }

  /** Em grupo próprio, como num terminal: o Ctrl-C de mentira não alcança quem testa. */
  async function instalarNoTerminal() {
    const filho = spawn("/bin/bash", [script("instalar.sh")], {
      env: ambiente(semPortas),
      detached: true,
    });
    let stderr = "";
    filho.stderr?.on("data", (pedaco) => {
      stderr += pedaco;
    });
    const status = await new Promise<number | null>((resolver) => filho.on("close", resolver));
    return { status, stderr };
  }

  it.each([
    ["a compilação falha", "falha-compilacao"],
    ["a pessoa aperta Ctrl-C na compilação", "interrompe"],
  ])(
    "na retomada, se %s antes de haver endereço, a anterior volta ligada ao banco",
    async (_, o) => {
      cortadaDepoisDeMigrar();
      provocar(o);

      const saida = await instalarNoTerminal();

      expect(saida.status).not.toBe(0);
      expect(saida.stderr).toContain("voltou ao ar");
      expect(bancoDoServico()).toBe(BANCO_DO_SERVICO);
    },
  );

  it("sem endereço do banco, nada sobe, e a mensagem diz o que rodar", () => {
    cortadaDepoisDeMigrar();
    provocar("falha-compilacao");
    provocar("sem-endereco");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).not.toContain("voltou ao ar");
    expect(saida.stderr).toMatch(/NÃO voltou.*abrir\.sh/);
    expect(vivos()).toEqual([]);
  });

  it("abrir.sh religa o serviço que está no ar respondendo erro", () => {
    instalada();
    const [pid, pasta_] = readFileSync(join(pasta, "porta-3991"), "utf8").split("|");
    // O mesmo processo do recibo, sem endereço de banco: responde a página e erra ao entrar.
    writeFileSync(join(pasta, "porta-3991"), `${pid}|${pasta_}|\n`);

    const saida = rodar("abrir.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(bancoDoServico()).toBe(BANCO_DO_SERVICO);
    expect(noRecibo("processo")).not.toBe(pid);
  });

  it("abrir.sh não diz que está tudo certo quando o serviço continua respondendo erro", () => {
    instalada();
    provocar("falha-conferencia", "9");

    const saida = rodar("abrir.sh");

    expect(saida.status).not.toBe(0);
    expect(saida.stdout).not.toContain("Serviço local em");
    expect(saida.stderr).toContain("responde erro");
  });

  it("o serviço fica em sessão própria: Ctrl-C e o Terminal fechado não o alcançam", () => {
    const { processo } = instalada();

    const grupo = execFileSync("/bin/ps", ["-o", "pgid=", "-p", processo], { encoding: "utf8" });

    expect(grupo.trim()).toBe(processo);
  });
  it.each(["TERM", "INT", "HUP"] as const)(
    "o serviço religado depois de uma falha obedece a %s: não herda os sinais ignorados",
    async (sinal) => {
      instalada();
      falharNaTroca();
      expect(rodar("instalar.sh", semPortas).status).not.toBe(0);
      const religado = noRecibo("processo");
      expect(noAr(religado)).toBe(true);

      process.kill(Number(religado), `SIG${sinal}`);

      await vi.waitFor(() => expect(noAr(religado)).toBe(false), { timeout: 3000 });
    },
  );
  // Instalar espera os dez segundos da prova, e remover, os dele.
  it("um serviço que ignora TERM não prende ninguém: depois de dez segundos, KILL", {
    timeout: 90_000,
  }, () => {
    instalacaoDeMentira();
    provocar("surdo");
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    const processo = noRecibo("processo");
    const antes = Date.now();

    const saida = rodar("remover.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(noAr(processo)).toBe(false);
    expect(Date.now() - antes).toBeGreaterThan(9000);
  });
  it("compila e serve com a telemetria do Next desligada", () => {
    instalada();

    expect(chamadas()).toContain("telemetria na compilação: 1");
    expect(ler(join(pasta, "subidas")).map((linha) => linha.split(" ")[1])).toEqual(["1", "1"]);
  });
});
