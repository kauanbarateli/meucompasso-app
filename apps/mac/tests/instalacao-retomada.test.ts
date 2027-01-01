/** Atualização cortada: o que abrir.sh e instalar.sh fazem depois. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  ambiente,
  BANCO_DO_SERVICO,
  bancoDoServico,
  chamadas,
  comTarefas,
  copias,
  cortarNaTroca,
  instalada,
  interromper,
  ler,
  migracaoNova,
  noAr,
  noRecibo,
  pasta,
  provocar,
  quatroVersoes,
  restauracoes,
  rodar,
  script,
  semPortas,
  travas,
  vivos,
} from "./instalacao-de-mentira.ts";

travas(() => {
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
    await vi.waitFor(() => expect(noRecibo("processo")).not.toBe(processo), { timeout: 30_000 });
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
});
