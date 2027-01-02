import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { conectar } from "../local.ts";
import { assumir, naVez } from "../troca-de-base.ts";

const admin = () => ({ ...inject("banco"), banco: "postgres" });
const ORFA = fileURLToPath(new URL("./orfa.ts", import.meta.url));
const APP_DE_TESTE = fileURLToPath(new URL("../app-de-teste.ts", import.meta.url));

let base: string;
let volta: string;
let trava: string;
let filhos: ReturnType<typeof orfa>[];

async function consultar<T>(banco: string, consulta: string): Promise<T[]> {
  const conexao = await conectar(admin(), admin().usuario, banco);
  try {
    return (await conexao.query(consulta)).rows as T[];
  } finally {
    await conexao.end();
  }
}

const tarefas = async () =>
  (await consultar<{ titulo: string }>(base, "SELECT titulo FROM t ORDER BY titulo")).map(
    (linha) => linha.titulo,
  );

/** A execução que tem a instalação agora, como o script a escreve na trava. */
const daVez = (execucao: string) => writeFileSync(trava, `${execucao}\n`);
const assumirComo = (execucao: string) => assumir(admin(), execucao, () => execucao);

/** A restauração em um processo à parte, que avisa onde está e espera para seguir. */
function orfa(execucao: string) {
  const processo = spawn(
    process.execPath,
    [ORFA, JSON.stringify({ admin: admin(), execucao, trava, base, volta })],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const linhas = createInterface({ input: processo.stdout })[Symbol.asyncIterator]();
  return {
    processo,
    disse: async () => String((await linhas.next()).value),
    vai: () => processo.stdin.write("vai\n"),
  };
}

beforeEach(async () => {
  base = `troca_${randomBytes(6).toString("hex")}`;
  volta = `${base}_volta`;
  trava = join(mkdtempSync(join(tmpdir(), "troca-")), "trava");
  filhos = [];
  for (const [nome, titulo] of [
    [base, "escrita no banco em uso"],
    [volta, "da cópia antiga"],
  ] as const) {
    await consultar("postgres", `CREATE DATABASE ${nome}`);
    await consultar(nome, `CREATE TABLE t (titulo text); INSERT INTO t VALUES ('${titulo}')`);
  }
});

afterEach(async () => {
  for (const { processo } of filhos) processo.kill("SIGKILL");
  for (const nome of [base, volta]) {
    await consultar("postgres", `DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
  }
  rmSync(join(trava, ".."), { recursive: true, force: true });
});

describe("a troca de banco", { timeout: 60_000 }, () => {
  it("uma restauração órfã, solta depois de outra assumir, não apaga o banco em uso", async () => {
    daVez("1 antes");
    const antiga = orfa("1 antes");
    filhos.push(antiga);
    expect(await antiga.disse()).toBe("assumi");
    antiga.processo.kill("SIGSTOP");

    daVez("2 depois");
    await assumirComo("2 depois");
    antiga.processo.kill("SIGCONT");
    antiga.vai();

    expect(await antiga.disse()).toContain("Outra execução assumiu");
    expect(await tarefas()).toEqual(["escrita no banco em uso"]);
  });

  it("parada com a trava na mão, é encerrada por quem assume, e não apaga ao voltar", async () => {
    daVez("1 antes");
    const antiga = orfa("1 antes");
    filhos.push(antiga);
    await antiga.disse();
    antiga.vai();
    expect(await antiga.disse()).toBe("com a trava");
    antiga.processo.kill("SIGSTOP");

    daVez("2 depois");
    await assumirComo("2 depois");
    await naVez(admin(), "2 depois", async () => {});
    antiga.processo.kill("SIGCONT");
    antiga.vai();

    expect(await antiga.disse()).toContain("parei:");
    expect(await tarefas()).toEqual(["escrita no banco em uso"]);
  });

  it("uma remoção que ficou para trás não apaga o volume", () => {
    daVez("2 depois");

    const antiga = spawnSync(process.execPath, [APP_DE_TESTE, "apagar"], {
      encoding: "utf8",
      env: {
        ...process.env,
        BANCO_PROJETO: `${base}_sem_dono`,
        BANCO_PORTA: "1",
        BANCO_RAIZ: join(trava, ".."),
        BANCO_OPERACAO: "1 antes",
        BANCO_TRAVA: trava,
      },
    });

    expect(antiga.status).not.toBe(0);
    expect(antiga.stderr).toContain("Outra execução assumiu");
  });

  it("a que ficou para trás não assume de volta", async () => {
    daVez("2 depois");
    await assumirComo("2 depois");

    await assumir(admin(), "1 antes", () => "2 depois");

    await expect(naVez(admin(), "1 antes", async () => {})).rejects.toThrow(/Outra execução/);
    await expect(naVez(admin(), "2 depois", async () => "feito")).resolves.toBe("feito");
  });
});
