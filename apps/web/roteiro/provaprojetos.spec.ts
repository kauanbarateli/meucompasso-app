// capturas: provaprojetos --project=safari
/** Fotografia de prova. Projetos e Agenda no app montado, encerrado à força, no Mac descartável. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const saida = join(raiz, "test-results/fidelidade/prova");
const log: string[] = [];
const falhas: string[] = [];
const exec = (cmd: string, args: string[]) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 400_000 }).trim();
const conferir = (ok: boolean, o_que: string) => {
  log.push(`${ok ? "PASSA" : "FALHA"} ${o_que}`);
  if (!ok) falhas.push(o_que);
};

/** A ponte não garante a ordem dos campos. */
const canonico = (v: unknown): string =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );

interface Linha {
  id: string;
  valor: { version: number; fields: Record<string, unknown> };
}
interface Estado {
  linhas: Linha[];
  projetos: string[];
  grade: string[];
}

test("Projetos e Agenda encerrados à força no meio de cada comando", async () => {
  test.setTimeout(1_500_000);
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const dir = mkdtempSync(join(temp, "projetos-"));
  let binario = "";
  let n = 0;
  async function abrir(modo: string, golpe?: { passo: number; espera: number }) {
    const filho = spawn(binario, [modo, String(n)], { cwd: raiz, timeout: 60_000 });
    const fim = new Promise<[number | null, string | null]>((ok, mal) => {
      filho.once("error", mal);
      filho.once("close", (c, s) => ok([c, s]));
    });
    filho.stderr.resume();
    let pediu = 0;
    let mostrou = 0;
    let estado: Estado | undefined;
    const partes: string[] = [];
    const resto: string[] = [];
    createInterface({ input: filho.stdout }).on("line", (linha) => {
      const [palavra, numero] = linha.split(" ");
      if (palavra === "pede") pediu = Number(numero);
      else if (palavra === "mostrou") mostrou = Number(numero);
      else if (palavra === "parte") partes.push(Buffer.from(String(numero), "base64").toString());
      else if (linha === "estado") estado = JSON.parse(partes.join(""));
      else if (linha === "ponte") {
        if (golpe && pediu === golpe.passo) {
          if (golpe.espera) setTimeout(() => filho.kill("SIGKILL"), golpe.espera);
          else filho.kill("SIGKILL");
        }
      } else resto.push(linha);
    });
    const [codigo, sinal] = await fim;
    return { codigo, sinal, pediu, mostrou, estado, resto };
  }
  const ler = async () => {
    const r = await abrir("projetos-confere");
    if (r.codigo !== 0 || !r.estado) throw Error(`conferência: ${r.resto.slice(-3)}`);
    return r.estado;
  };
  const tipo = (l: Linha) => l.id.split("~")[0] as string;
  const recibo = (l: Linha) => tipo(l) === "recibo";
  const excluido = (l: Linha) => l.valor.fields.deleted_at != null;
  /** O que os k comandos deixaram, sem identificador nem hora. */
  const forma = (novos: Linha[]) =>
    novos
      .filter((l) => !recibo(l))
      .map((l) => {
        const projeto = novos.find((p) => p.id === `projeto~${l.valor.fields.project}`);
        return `${tipo(l)} v${l.valor.version}${excluido(l) ? " excluído" : ""}${projeto ? " ligado" : ""}`;
      })
      .sort()
      .join(" | ");
  const formas = new Map<number, string>();
  const contagem: Record<string, number> = {};
  try {
    mkdirSync(saida, { recursive: true });
    exec("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
    exec("bash", ["apps/mac/local/montar.sh", dir, "1", "prova"]);
    const nome = readdirSync(join(dir, "prova")).find((x) => x.endsWith(".app"));
    if (!nome) throw Error("sem pacote");
    binario = join(dir, "prova", nome, "Contents/MacOS/AppLocal");
    let antes = await ler();
    conferir(antes.linhas.length === 0, `começa vazio (${antes.linhas.length})`);
    const comparar = (agora: Estado) => {
      const velhos = new Map(antes.linhas.map((l) => [l.id, canonico(l.valor)]));
      const hoje = new Map(agora.linhas.map((l) => [l.id, canonico(l.valor)]));
      return {
        novos: agora.linhas.filter((l) => !velhos.has(l.id)),
        sumidos: antes.linhas.filter((l) => !hoje.has(l.id)),
        mudados: antes.linhas.filter((l) => hoje.has(l.id) && hoje.get(l.id) !== velhos.get(l.id)),
      };
    };
    const tentar = async (
      titulo: string,
      modo: string,
      golpe?: { passo: number; espera: number },
      exato?: number,
    ) => {
      const r = await abrir(modo, golpe);
      const agora = await ler();
      const { novos, sumidos, mudados } = comparar(agora);
      const k = novos.filter(recibo).length;
      const problemas: string[] = [];
      if (golpe || exato !== undefined) {
        if (r.sinal !== "SIGKILL") problemas.push(`não caiu: ${r.codigo} ${r.resto.slice(-2)}`);
      } else if (r.codigo !== 0) problemas.push(`saída ${r.codigo} ${r.resto.slice(-2)}`);
      if (sumidos.length) problemas.push(`sumiu ${sumidos.map((l) => l.id)}`);
      if (mudados.length) problemas.push(`mudou o antigo ${mudados.map((l) => l.id)}`);
      if (k < r.mostrou) problemas.push(`a tela dava ${r.mostrou} por salvos e o disco tem ${k}`);
      if (k > r.pediu) problemas.push(`disco ${k} além do pedido ${r.pediu}`);
      if (exato !== undefined && k !== exato) problemas.push(`esperava ${exato}, ficou ${k}`);
      const vista = forma(novos);
      if (!formas.has(k)) formas.set(k, vista);
      if (formas.get(k) !== vista) problemas.push(`${k} comandos deixaram [${vista}]`);
      const projeto = novos.find((l) => tipo(l) === "projeto");
      const evento = novos.find((l) => tipo(l) === "evento");
      const reserva = novos.find((l) => tipo(l) === "reserva");
      const naTela = (ok: boolean, l: Linha | undefined, o_que: string) => {
        if (ok !== (!!l && !excluido(l))) problemas.push(`tela diferente do disco: ${o_que}`);
      };
      naTela(agora.projetos.includes(`Atlas ${n}`), projeto, "projeto");
      naTela(agora.grade.includes(`Caderno ${n}`), evento, "evento");
      naTela(agora.grade.includes(`Enseada ${n}`), reserva, "reserva");
      antes = agora;
      contagem[`${r.pediu}→${k}`] = (contagem[`${r.pediu}→${k}`] ?? 0) + 1;
      conferir(
        problemas.length === 0,
        `${titulo} · pediu ${r.pediu} · tela ${r.mostrou} · disco ${k} ${problemas.join(" ; ")}`,
      );
    };
    const comandos = [
      "criar projeto",
      "criar tarefa do projeto",
      "ligar tarefa ao projeto",
      "reservar horário",
      "excluir projeto",
      "restaurar projeto",
      "criar evento",
      "excluir evento",
      "restaurar evento",
    ];
    n++;
    await tentar("sem queda, os nove comandos", "projetos-9");
    if (falhas.length) throw Error("sem queda já falhou");
    for (let k = 0; k < 9; k++) {
      n++;
      await tentar(`queda dentro da gravação de ${comandos[k]}`, `golpe-${k}-projetos`, undefined, k);
    }
    for (const espera of [0, 4, 15]) {
      for (const passo of [1, 3, 4, 5, 6, 7, 8, 9]) {
        n++;
        await tentar(`${comandos[passo - 1]}, queda ${espera} ms depois do pedido`, "projetos-9", {
          passo,
          espera,
        });
      }
    }
    for (const [k, vista] of [...formas].sort((a, b) => a[0] - b[0])) log.push(`${k}: ${vista}`);
    log.push(`pedido→disco: ${JSON.stringify(contagem)}`);
    // Esvaziar: a queda não apaga nada; sem queda, saem só os projetos excluídos e as ligações deles.
    const mortos = antes.linhas.filter((l) => tipo(l) === "projeto" && excluido(l));
    const ids = new Set(mortos.map((l) => l.id.split("~")[1]));
    conferir(ids.size > 0, `há projetos excluídos para esvaziar (${ids.size})`);
    for (const modo of ["golpe-0-esvaziar", "projetos-esvaziar"]) {
      const r = await abrir(modo);
      const agora = await ler();
      const { novos, sumidos, mudados } = comparar(agora);
      const caiu = modo.startsWith("golpe");
      if (caiu) {
        conferir(
          r.sinal === "SIGKILL" && !novos.length && !sumidos.length && !mudados.length,
          `queda dentro do esvaziar: novos ${novos.length}, sumidos ${sumidos.length}, mudados ${mudados.length} ${r.resto.slice(-2)}`,
        );
      } else {
        const alheios = sumidos.filter(
          (l) => !ids.has(l.id.split("~")[1]) && !ids.has(String(l.valor.fields.project)),
        );
        const foram = sumidos.filter((l) => tipo(l) === "projeto").length;
        conferir(
          r.codigo === 0 && foram === ids.size && !alheios.length,
          `esvaziar: ${foram} de ${ids.size} projetos, alheios ${alheios.map((l) => l.id)} ${r.resto.slice(-2)}`,
        );
        const contar = (e: Estado, t: string) => e.linhas.filter((l) => tipo(l) === t).length;
        log.push(
          `sumidos ${JSON.stringify(sumidos.map(tipo))} · mudados ${JSON.stringify(mudados.map(tipo))}`,
        );
        for (const t of ["tarefa", "evento", "reserva"])
          conferir(contar(antes, t) === contar(agora, t), `esvaziar mantém ${t}: ${contar(agora, t)}`);
      }
      antes = agora;
    }
    const plist = join(dir, "prova", nome, "Contents/Info.plist");
    const id = exec("plutil", ["-extract", "CFBundleIdentifier", "raw", plist]);
    const banco = join(
      homedir(),
      "Library/Containers",
      id,
      "Data/Library/Application Support",
      `${id}.dados/local.sqlite`,
    );
    try {
      log.push(`integridade: ${exec("sqlite3", ["-readonly", banco, "PRAGMA integrity_check"])}`);
    } catch {
      log.push("integridade: sem leitura de fora do app");
    }
  } catch (e) {
    conferir(false, `parou: ${String(e).slice(0, 500)}`);
  } finally {
    log.push(`falhas: ${falhas.length}`);
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
  expect(falhas).toEqual([]);
});
