// capturas: provahabitos --project=safari
/** Fotografia de prova. Hábitos no app montado, encerrado à força, no Mac descartável. */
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
const exec = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 400_000, input }).trim();
const conferir = (ok: boolean, o_que: string) => {
  log.push(`${ok ? "PASSA" : "FALHA"} ${o_que}`);
  if (!ok) falhas.push(o_que);
};
const auxiliar = `
#import <Cocoa/Cocoa.h>
int main(int argc, const char **argv) { @autoreleasepool {
  if (argc != 2) return 1;
  pid_t pid = atoi(argv[1]);
  NSArray *windows = (__bridge NSArray *)CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
  for (NSDictionary *w in windows)
    if ([w[@"kCGWindowOwnerPID"] intValue] == pid && [w[@"kCGWindowLayer"] intValue] == 0) {
      printf("%u", [w[@"kCGWindowNumber"] unsignedIntValue]); return 0; }
  return 4;
} }`;

interface Habito {
  id: string;
  version: number;
  nome: string;
  campos: string[];
  recibos: number;
}
interface Estado {
  itens: string;
  habitos: Habito[];
  tela: { nome: string; marcados: number }[];
  arquivados: string[];
}

test("Hábitos encerrado à força no meio de cada gesto", async () => {
  test.setTimeout(1_500_000);
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const dir = mkdtempSync(join(temp, "habitos-"));
  const janela = join(dir, "janela");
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
    const resto: string[] = [];
    createInterface({ input: filho.stdout }).on("line", (linha) => {
      const [palavra, numero] = linha.split(" ");
      if (palavra === "pede") pediu = Number(numero);
      else if (palavra === "mostrou") mostrou = Number(numero);
      else if (palavra === "estado") estado = JSON.parse(linha.slice(7));
      else if (palavra === "foto") {
        const id = exec(janela, [String(filho.pid)]);
        exec("/usr/sbin/screencapture", ["-x", "-o", `-l${id}`, join(saida, `${numero}.png`)]);
      } else if (linha === "ponte") {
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
    const r = await abrir("habitos-confere");
    if (r.codigo !== 0 || !r.estado) throw Error(`conferência: ${r.resto.slice(-3)}`);
    return r.estado;
  };
  // Marcas e arquivo, por inteiro, depois de k gestos. Os dias são os últimos dois da semana.
  const formas = [[], [], ["H"], ["O", "H"], ["O"], ["O", "A"], ["O"]];
  const campo = (d: Date) =>
    `day_${d.getFullYear()}_${String(d.getMonth() + 1).padStart(2, "0")}_${String(d.getDate()).padStart(2, "0")}`;
  const hoje = new Date();
  const ontem = new Date(hoje.getTime() - 86_400_000);
  const esperado = (k: number) =>
    (formas[k] as string[])
      .map((f) =>
        f === "H"
          ? `${campo(hoje)}=true`
          : f === "O"
            ? `${campo(ontem)}=true`
            : `${campo(hoje).replace("day", "archive")}=null`,
      )
      .sort()
      .join("|");
  try {
    mkdirSync(saida, { recursive: true });
    exec("xcrun", ["clang", "-framework", "Cocoa", "-framework", "CoreGraphics", "-x", "objective-c", "-", "-o", janela], auxiliar);
    exec("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
    exec("bash", ["apps/mac/local/montar.sh", dir, "1", "prova"]);
    const nome = readdirSync(join(dir, "prova")).find((x) => x.endsWith(".app"));
    if (!nome) throw Error("sem pacote");
    binario = join(dir, "prova", nome, "Contents/MacOS/AppLocal");
    let antes = await ler();
    log.push(`menu: ${antes.itens}`);
    conferir(antes.itens === "Tarefas,Notas,Hábitos,Ajustes", "o menu tem Tarefas, Notas e Hábitos, e Ajustes no pé");
    conferir(antes.habitos.length === 0, "começa vazio");
    for (const tema of ["claro", "grafite"]) await abrir(`habitos-foto-${tema}-inicio`);
    const contagem: Record<string, number> = {};
    const tentar = async (titulo: string, modo: string, golpe?: { passo: number; espera: number }, exato?: number) => {
      const r = await abrir(modo, golpe);
      const agora = await ler();
      const novos = agora.habitos.filter((h) => !antes.habitos.some((v) => v.id === h.id));
      const velhos = agora.habitos.filter((h) => antes.habitos.some((v) => v.id === h.id));
      const k = novos[0]?.version ?? 0;
      const problemas: string[] = [];
      if (golpe || exato !== undefined) {
        if (r.sinal !== "SIGKILL") problemas.push(`não caiu: ${r.codigo} ${r.resto.slice(-2)}`);
      } else if (r.codigo !== 0) problemas.push(`saída ${r.codigo} ${r.resto.slice(-2)}`);
      if (JSON.stringify(velhos) !== JSON.stringify(antes.habitos)) problemas.push("os hábitos anteriores mudaram");
      if (novos.length > 1) problemas.push("hábito em dobro");
      if (novos[0] && novos[0].campos.join("|") !== esperado(k)) problemas.push(`disco ${novos[0].campos} com ${k} gestos`);
      if (novos[0] && novos[0].recibos !== k) problemas.push(`recibos ${novos[0].recibos}, gestos ${k}`);
      if (k < r.mostrou) problemas.push(`a tela dava ${r.mostrou} por salvos e o disco tem ${k}`);
      if (k > r.pediu) problemas.push(`disco ${k} além do pedido ${r.pediu}`);
      if (exato !== undefined && k !== exato) problemas.push(`esperava ${exato}, ficou ${k}`);
      // O que a tela mostra ao reabrir é o que está no disco.
      for (const h of agora.habitos) {
        const arquivado = h.campos.some((c) => c.startsWith("archive_") && c.endsWith("=null"));
        const marcas = h.campos.filter((c) => c.startsWith("day_")).length;
        const naTela = agora.tela.filter((t) => t.nome === h.nome);
        const ok = arquivado
          ? agora.arquivados.includes(h.nome) && !naTela.length
          : naTela.length === 1 && naTela[0]?.marcados === marcas;
        if (!ok) problemas.push(`tela diferente do disco em ${h.nome}`);
      }
      antes = agora;
      contagem[`${r.pediu}→${k}`] = (contagem[`${r.pediu}→${k}`] ?? 0) + 1;
      conferir(problemas.length === 0, `${titulo} · pediu ${r.pediu} · tela ${r.mostrou} · disco ${k} ${problemas.join(" ; ")}`);
    };
    const gestos = ["criar", "marcar hoje", "marcar ontem", "desmarcar hoje", "arquivar", "desarquivar"];
    for (let k = 0; k < 6; k++) {
      n++;
      await tentar(`queda dentro da gravação de ${gestos[k]}`, `golpe-${k}-habitos`, undefined, k);
    }
    for (const espera of [0, 2, 6, 15]) {
      for (let passo = 1; passo <= 6; passo++) {
        n++;
        await tentar(`${gestos[passo - 1]}, queda ${espera} ms depois do pedido`, "habitos-6", { passo, espera });
      }
    }
    n++;
    await tentar("sem queda, os seis gestos", "habitos-6");
    log.push(`pedido→disco: ${JSON.stringify(contagem)}`);
    for (const tema of ["claro", "grafite"]) {
      await abrir(`habitos-foto-${tema}-semana`);
      await abrir(`habitos-foto-${tema}-menu`);
    }
    const plist = join(dir, "prova", nome, "Contents/Info.plist");
    const id = exec("plutil", ["-extract", "CFBundleIdentifier", "raw", plist]);
    const banco = join(homedir(), "Library/Containers", id, "Data/Library/Application Support", `${id}.dados/local.sqlite`);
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
