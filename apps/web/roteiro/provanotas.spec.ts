// capturas: provanotas --project=safari
/** Fotografia de prova. Mac descartável, app montado e arquivos de verdade. */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, chownSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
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
const nota = (texto: string) => log.push(texto);
function conferir(ok: boolean, o_que: string) {
  log.push(`${ok ? "PASSA" : "FALHA"} ${o_que}`);
  if (!ok) falhas.push(o_que);
}
const auxiliar = `
#import <Cocoa/Cocoa.h>
int main(int argc, const char **argv) { @autoreleasepool {
  if (argc != 3) return 1;
  pid_t pid = atoi(argv[1]);
  NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
  if (pid <= 1 || ![app.bundleIdentifier hasSuffix:@".prova"]) return 2;
  if (!strcmp(argv[2], "sair")) return [app terminate] ? 0 : 3;
  NSArray *windows = (__bridge NSArray *)CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
  for (NSDictionary *w in windows)
    if ([w[@"kCGWindowOwnerPID"] intValue] == pid && [w[@"kCGWindowLayer"] intValue] == 0) {
      printf("%u", [w[@"kCGWindowNumber"] unsignedIntValue]); return 0; }
  return 4;
} }`;

/** Tudo o que o Finder mostra de um arquivo, e os bytes. */
function retrato(arquivo: string) {
  const s = lstatSync(arquivo);
  // O macOS escreve estes dois por conta própria em todo arquivo que um app isolado grava ou move.
  const doSistema = ["com.apple.provenance", "com.apple.quarantine"];
  const nomes = exec("xattr", [arquivo]).split("\n").map((n) => n.trim()).filter((n) => n && !doSistema.includes(n)).sort();
  const attrs = nomes.map((n) => `${n}=${exec("xattr", ["-p", "-x", n, arquivo]).replace(/\s+/g, "")}`).join(";");
  return {
    soma: createHash("sha256").update(readFileSync(arquivo)).digest("hex"),
    bytes: s.size, modo: (s.mode & 0o777).toString(8), criado: Math.round(s.birthtimeMs / 1000),
    mexido: Math.round(s.mtimeMs / 1000), no: s.ino, etiquetas: attrs,
  };
}
type Retrato = ReturnType<typeof retrato>;
const difere = (a: Retrato, b: Retrato) => {
  if (a.etiquetas !== b.etiquetas) nota(`atributos antes ${a.etiquetas} · depois ${b.etiquetas}`);
  return (Object.keys(a) as (keyof Retrato)[]).filter((k) => a[k] !== b[k]).join(",") || "nada";
};

test("Junção de Notas no Mac descartável", async () => {
  test.setTimeout(1_500_000);
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const dir = mkdtempSync(join(temp, "junta-"));
  const pasta = join(dir, "Notas");
  const em = (...p: string[]) => join(pasta, ...p);
  const pedido = join(dir, "janela");
  let binario = "";
  type Ao = (linha: string, filho: ReturnType<typeof spawn>) => void | Promise<void>;
  async function abrir(modo: string, ao: Ao = () => {}, bin = binario) {
    nota(`--- ${modo}`);
    const filho = spawn(bin, [modo, "0"], { cwd: raiz, timeout: 100_000 });
    const fim = new Promise<[number | null, string | null]>((ok, mal) => {
      filho.once("error", mal);
      filho.once("close", (code, signal) => ok([code, signal]));
    });
    filho.stderr.resume();
    const linhas: string[] = [];
    for await (const linha of createInterface({ input: filho.stdout })) {
      if (linha === "ponte" || linha === "disco respondeu" || linha === "início") continue;
      linhas.push(linha);
      if (!/^(digitou|salvo)/.test(linha)) nota(linha);
      try {
        if (/^foto [a-z-]+$/.test(linha)) {
          const id = exec(pedido, [String(filho.pid), "janela"]);
          exec("/usr/sbin/screencapture", ["-x", "-o", `-l${id}`, join(saida, `${linha.slice(5)}.png`)]);
        } else if (linha === "sair" || linha === "tentar sair") exec(pedido, [String(filho.pid), "sair"]);
        else await ao(linha, filho);
      } catch (e) {
        nota(`ERRO ao atender ${linha}: ${String(e).slice(0, 200)}`);
      }
    }
    const [codigo, sinal] = await fim;
    nota(`fim ${modo} código ${codigo} sinal ${sinal}`);
    return { linhas, codigo, sinal };
  }
  const fase = async (nome: string, trabalho: () => Promise<void>) => {
    nota(`\n=== ${nome}`);
    try {
      await trabalho();
    } catch (e) {
      conferir(false, `${nome}: ${String(e).slice(0, 400)}`);
    }
  };
  const arvore = (onde: string) =>
    (readdirSync(onde, { recursive: true }) as string[]).sort().join(" | ");
  async function escolher(app: string, alvo: string) {
    const out = join(dir, `passo-${Math.random()}.txt`);
    exec("open", ["-W", "-n", "-a", app, alvo, "--stdout", out, "--args", "notes1", "0"]);
    return readFileSync(out, "utf8");
  }

  try {
    mkdirSync(saida, { recursive: true });
    mkdirSync(join(dir, "roteiro"));
    exec("xcrun", ["clang", "-framework", "Cocoa", "-framework", "CoreGraphics", "-x", "objective-c", "-", "-o", pedido], auxiliar);
    exec("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
    exec("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.prova-junta.ts", "--outDir", join(dir, "roteiro")]);
    exec("bash", ["apps/mac/local/montar.sh", dir, "1", "prova"]);
    const nome = readdirSync(join(dir, "prova")).find((n) => n.endsWith(".app"));
    if (!nome) throw Error("sem pacote");
    const app = join(dir, "prova", nome);
    binario = join(app, "Contents/MacOS/AppLocal");
    mkdirSync(pasta);
    expect(await escolher(app, pasta)).toContain("OK notes1");

    // Arquivos de fora, como os de outro editor.
    const tabela = "---\naliases: [um, dois]\ntags:\n  - obra\n---\n\n| Cor | Mistura |\n| --- | :-: |\n| Verde | Azul |\n\n<details>oi</details>\n\n> [!note] Aviso\n\nFim[^1]\n\n[^1]: nota   \n";
    const arquivos: Record<string, string | Buffer> = {
      "Simples.md": "Texto simples\n",
      "Tabela.md": tabela,
      "Marca.md": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(tabela)]),
      "Windows.md": "# Título\r\n\r\nLinha um\r\nLinha dois\r\n\r\n- a\r\n- b\r\n",
      "Propriedades.md": '---\nalias: "x: y"\ntags: [a, b] # comentário\ndata: 2020-01-02\n---\n\nCorpo antigo\n',
      "Grande.md": `# Grande\n\n${"linha comprida de texto\n".repeat(30_000)}`,
      "Vazio.md": "",
      "SemFim.md": "* item com asterisco\n* outro",
      "Diario.md": "Parte 0\n",
      "Viagem.md": "Roteiro\n",
      "Antiga.md": "De outro ano\n",
      "Pai/Solta.md": "No pai\n",
      "Pai/Filho/Dentro.md": "No filho\n",
      "Obra/Plano.md": "Plano da obra\n",
    };
    mkdirSync(em("Pai/Filho"), { recursive: true });
    mkdirSync(em("Obra"));
    for (const [n, t] of Object.entries(arquivos)) {
      writeFileSync(em(n), t);
      exec("xattr", ["-w", "com.apple.metadata:_kMDItemUserTags", "etiqueta-de-prova", em(n)]);
      chmodSync(em(n), 0o644);
      utimesSync(em(n), new Date("2020-03-04T12:00:00Z"), new Date("2020-03-04T12:00:00Z"));
    }
    writeFileSync(em("Obra/Foto.txt"), "anexo da obra");
    for (let i = 1; i <= 8; i++) writeFileSync(em(`Corrida ${i}.md`), "início\n");
    // Fora da pasta: nada daqui pode mudar.
    const fora = join(dir, "Fora.md");
    writeFileSync(fora, "segredo\n");
    mkdirSync(join(dir, "Segredos"));
    writeFileSync(join(dir, "Segredos/Segredo.md"), "segredo\n");
    symlinkSync(fora, em("Atalho.md"));
    symlinkSync(join(dir, "Segredos"), em("PastaAtalho"));
    linkSync(fora, em("Duro.md"));
    mkdirSync(em(".oculta"));
    writeFileSync(em(".oculta/Segredo.md"), "oculto\n");
    writeFileSync(em("A:B.md"), "nome estranho\n");
    writeFileSync(em("Foto.txt"), "anexo solto");
    const nomes = Object.keys(arquivos);
    const antes = Object.fromEntries(nomes.map((n) => [n, retrato(em(n))]));
    const deFora = () => [retrato(fora), retrato(join(dir, "Segredos/Segredo.md")), retrato(em(".oculta/Segredo.md")), retrato(em("A:B.md")), retrato(em("Foto.txt"))];
    const foraAntes = deFora();
    const dirAntes = readdirSync(dir).filter((n) => !n.startsWith("passo")).sort().join("|");
    const arvoreAntes = arvore(pasta);
    const foraIntacto = (q: string) => {
      const d = deFora().map((r, i) => difere(foraAntes[i] as Retrato, r));
      conferir(d.every((x) => x === "nada"), `arquivos de fora da pasta intactos ${q} ${d}`);
    };

    await fase("menu", async () => {
      const { linhas } = await abrir("areaMenu");
      const menu = linhas.find((l) => l.startsWith("menu ")) ?? "";
      conferir(menu !== "" && !/bitos/.test(menu), `Hábitos fora do menu (${menu})`);
    });
    await fase("limite da pasta", async () => {
      const { linhas, codigo } = await abrir("areaLimite");
      const aceitos = linhas.filter((l) => l.startsWith("R ACEITOU"));
      conferir(codigo === 0 && aceitos.length === 0, `nenhum caminho de fora aceito (${linhas.filter((l) => l.startsWith("R ")).length} tentativas) ${aceitos.join(" ; ")}`);
      foraIntacto("depois das tentativas");
      conferir(readdirSync(dir).filter((n) => !n.startsWith("passo")).sort().join("|") === dirAntes, "nada criado ao lado da pasta");
      conferir(arvore(pasta) === arvoreAntes, `nada criado na pasta`);
      nota(arvore(pasta));
    });
    await fase("arquivo que não está em UTF-8", async () => {
      writeFileSync(em("Latino.md"), Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a]));
      const soma = retrato(em("Latino.md")).soma;
      const { codigo } = await abrir("areaLatino");
      conferir(codigo === 0, "um arquivo em outra codificação não impede a lista das outras notas");
      conferir(retrato(em("Latino.md")).soma === soma, "arquivo em outra codificação intacto");
      renameSync(em("Latino.md"), join(dir, "passo-latino.md"));
    });
    await fase("arquivo e pasta sem permissão de leitura", async () => {
      writeFileSync(em("Trancada.md"), "sem permissão\n");
      chmodSync(em("Trancada.md"), 0);
      conferir((await abrir("areaTrancada")).codigo === 0, "um arquivo sem permissão não impede a lista das outras notas");
      chmodSync(em("Trancada.md"), 0o600);
      renameSync(em("Trancada.md"), join(dir, "passo-trancada.md"));
      mkdirSync(em("Fechada"));
      chmodSync(em("Fechada"), 0);
      conferir((await abrir("areaTrancada")).codigo === 0, "uma pasta sem permissão não impede a lista das outras notas");
      chmodSync(em("Fechada"), 0o700);
      renameSync(em("Fechada"), join(dir, "passo-fechada"));
    });
    await fase("só abrir e fechar", async () => {
      const { codigo, linhas } = await abrir("areaAbrir");
      conferir(codigo === 0, `abriu ${linhas.filter((l) => l.startsWith("abriu")).length} notas e fechou`);
      for (const n of nomes) {
        const d = difere(antes[n] as Retrato, retrato(em(n)));
        conferir(d === "nada", `${n} igual depois de aberto, mudou: ${d}`);
      }
    });
    await fase("comandos sobre arquivos de fora", async () => {
      await abrir("areaDados", (linha) => {
        for (const n of ["Tabela", "Marca"])
          if (linha === `confere ${n}`) {
            const p = em(".excluidas", `${n}.md`);
            const d = existsSync(p) ? difere(antes[`${n}.md`] as Retrato, retrato(p)) : "sumiu";
            conferir(d === "nada", `${n}.md igual em Excluídas, mudou: ${d}`);
          }
        if (linha === "confere anexo renomeado") {
          nota(arvore(pasta));
          conferir(readFileSync(em("Reforma/Foto.txt"), "utf8") === "anexo da obra", "anexo acompanha o caderno renomeado");
        }
        if (linha === "confere anexo excluido") {
          nota(arvore(pasta));
          conferir(readFileSync(em("Reforma/Foto.txt"), "utf8") === "anexo da obra", "remover caderno mantém o anexo");
        }
      });
      for (const n of ["Tabela.md", "Marca.md"]) {
        const d = difere(antes[n] as Retrato, retrato(em(n)));
        conferir(d === "nada", `${n} igual depois de restaurado, mudou: ${d}`);
      }
      for (const n of ["Simples.md", "Propriedades.md"]) {
        const d = difere(antes[n] as Retrato, retrato(em(n)));
        nota(`${n} editado · ${JSON.stringify(readFileSync(em(n), "utf8"))}`);
        conferir(!/modo|criado|etiquetas/.test(d), `${n} editado mantém etiqueta, data de criação e permissão, mudou: ${d}`);
      }
      conferir(!existsSync(em("Pai/Filho/Dentro.md")) && arvore(em(".excluidas")).includes("Dentro"), "nota dentro de Pai / Filho vai para Excluídas");
      nota(arvore(pasta));
      foraIntacto("depois dos comandos");
    });
    await fase("índice refeito", async () => {
      await abrir("areaRebuild");
    });
    await fase("esvaziar", async () => {
      writeFileSync(em(".excluidas/Foto.jpg"), "foto");
      mkdirSync(em(".excluidas/Sobra"), { recursive: true });
      writeFileSync(em(".excluidas/Sobra/Leia.txt"), "texto");
      symlinkSync(fora, em(".excluidas/Ligada.md"));
      linkSync(fora, em(".excluidas/Dura.md"));
      const ativas = () => nomes.concat("Reforma/Foto.txt").filter((n) => existsSync(em(n))).map((n) => `${n} ${retrato(em(n)).soma}`).join("|");
      const previas = ativas();
      const lixo = arvore(em(".excluidas"));
      const { linhas } = await abrir("areaEsvaziar", (linha) => {
        if (linha === "confere cancelado") conferir(arvore(em(".excluidas")) === lixo, "cancelar não apaga nada");
      });
      nota(`restou em Excluídas: ${arvore(em(".excluidas"))}`);
      conferir(linhas.some((l) => l === "sem confirmar true") && linhas.some((l) => l === "cancelado true"), "só esvazia depois de confirmar");
      conferir(linhas.some((l) => l.startsWith("depois 0 na tela")) && !["Antiga", "Plano", "Solta"].some((n) => arvore(em(".excluidas")).includes(n)), "depois de confirmar, as notas excluídas saem da tela e do disco");
      conferir(ativas() === previas, "notas ativas e anexo intactos ao esvaziar");
      conferir(existsSync(em(".excluidas/Foto.jpg")) && existsSync(em(".excluidas/Sobra/Leia.txt")), "o que não é nota continua em Excluídas");
      foraIntacto("depois de esvaziar");
    });
    await fase("edição ao mesmo tempo", async () => {
      const previa: Record<number, boolean> = {};
      await abrir("areaCorrida", async (linha) => {
        const d = /^digitou (\d+)$/.exec(linha);
        if (d) {
          const i = Number(d[1]);
          await new Promise((ok) => setTimeout(ok, [0, 5, 12, 20, 35, 50, 80, 1][i - 1]));
          const alvo = em(`Corrida ${i}.md`);
          previa[i] = readFileSync(alvo, "utf8").includes(`dentro ${i}`);
          const outro = em(`.fora-${i}`);
          writeFileSync(outro, `fora ${i}\n`);
          renameSync(outro, alvo);
        }
        const c = /^confere (\d+)$/.exec(linha);
        if (c) {
          const i = Number(c[1]);
          const textos = readdirSync(pasta).filter((n) => n.startsWith(`Corrida ${i}`)).map((n) => [n, readFileSync(em(n), "utf8")]);
          const junto = JSON.stringify(textos);
          conferir(junto.includes(`fora ${i}`), `corrida ${i}: texto de fora presente ${junto}`);
          conferir(previa[i] === true || junto.includes(`dentro ${i}`), `corrida ${i}: texto do app presente (gravado antes da troca: ${previa[i]})`);
        }
      });
    });
    await fase("queda no meio da gravação", async () => {
      for (const ms of [30, 90, 150, 220, 300, 410, 520, 640, 770, 900, 1100, 1300]) {
        let salvo = -1;
        let digitado = -1;
        let armado = false;
        const r = await abrir("areaGolpe", (linha, filho) => {
          const m = /^(salvo|digitou) (\d+)$/.exec(linha);
          if (m?.[1] === "salvo") salvo = Number(m[2]);
          if (m?.[1] === "digitou") digitado = Number(m[2]);
          if (m && !armado) {
            armado = true;
            setTimeout(() => filho.kill("SIGKILL"), ms);
          }
        });
        const disco = readFileSync(em("Diario.md"), "utf8");
        const noDisco = Number(/Parte (\d+)/.exec(disco)?.[1] ?? -1);
        conferir(r.sinal === "SIGKILL" && disco.trimEnd().endsWith(noDisco ? "fim" : "0") && noDisco >= salvo, `queda em ${ms} ms: arquivo inteiro na parte ${noDisco}, última confirmada ${salvo}, última digitada ${digitado}`);
      }
      const { linhas } = await abrir("areaVer");
      const texto = linhas.find((l) => l.startsWith("texto ")) ?? "";
      nota(`disco depois de reabrir: ${readFileSync(em("Diario.md"), "utf8").slice(0, 60)}`);
      conferir(texto.trimEnd().endsWith("fim"), `reabre com o texto inteiro: ${texto}`);
      const sobras = readdirSync(pasta).filter((n) => /^\.(saving|deleting)-/.test(n));
      conferir(sobras.length === 0, `temporários deixados pela queda: ${sobras.length}`);
      nota(`cópias de conflito: ${readdirSync(pasta).filter((n) => n.startsWith("Diario")).join(" | ")}`);
    });
    await fase("quanto uma queda leva sem pausa", async () => {
      for (const ms of [4000, 12000, 33000]) {
        let digitado = "";
        let armado = false;
        await abrir("areaDigita", (linha, filho) => {
          if (linha.startsWith("digitou")) digitado = linha;
          if (!armado && linha.startsWith("digitou")) {
            armado = true;
            setTimeout(() => filho.kill("SIGKILL"), ms);
          }
        });
        const { linhas } = await abrir("areaVer");
        nota(`MEDIDA queda depois de ${ms} ms digitando sem pausa: última digitada ${digitado} · ${linhas.find((l) => l.startsWith("texto"))}`);
      }
    });
    await fase("nota rápida e saída", async () => {
      const { codigo } = await abrir("areaRapida");
      const textos = readdirSync(pasta).filter((n) => n.endsWith(".md") && lstatSync(em(n)).isFile()).map((n) => readFileSync(em(n), "latin1"));
      conferir(codigo === 0 && textos.some((t) => t.includes("Lembrar da janela aberta")), "nota rápida aberta é gravada ao sair");
    });
    await fase("pasta some e volta com a janela aberta", async () => {
      const longe = join(dir, "Longe");
      const { codigo } = await abrir("areaPasta", (linha) => {
        if (linha === "tirar pasta") renameSync(pasta, longe);
        if (linha === "devolver pasta") {
          conferir(!existsSync(pasta), "nenhuma pasta vazia criada no lugar");
          renameSync(longe, pasta);
        }
      });
      if (existsSync(longe)) renameSync(longe, pasta);
      const t = readFileSync(em("Viagem.md"), "utf8");
      conferir(codigo === 0 && t.includes("Texto digitado sem a pasta"), `texto digitado sem a pasta chega ao arquivo: ${JSON.stringify(t)}`);
      nota(arvore(pasta));
      foraIntacto("no fim");
    });
    await fase("digitar e sair no mesmo instante", async () => {
      // A nota que nasceu em outro lugar do Mac traz o grupo de lá, e quem não é dele não pode repeti-lo.
      const meus = exec("id", ["-G"]).trim();
      let grupo = "nenhum de fora";
      for (const lugar of ["/private/tmp", "/private/var/tmp", "/Users/Shared", "/Library/Caches"]) {
        const fora = join(lugar, `nota-${process.pid}.md`);
        try { writeFileSync(fora, readFileSync(em("Viagem.md"))); } catch { continue; }
        const g = lstatSync(fora).gid;
        nota(`grupo em ${lugar}: ${g} · meus ${meus}`);
        if (meus.split(" ").includes(String(g))) { rmSync(fora); continue; }
        renameSync(fora, em("Viagem.md"));
        let recusa = "aceitou";
        try { chownSync(em("Viagem.md"), process.getuid!(), g); } catch (e) { recusa = (e as { code: string }).code; }
        grupo = `${g}, chown ${recusa}`;
        break;
      }
      const { codigo } = await abrir("areaSaiJa");
      const t = readFileSync(em("Viagem.md"), "utf8");
      conferir(codigo === 0 && t.includes("Digitado e fechado na hora"), `a última tecla chega ao arquivo, grupo de fora ${grupo}: ${JSON.stringify(t)}`);
    });
    await fase("identificador de nota que perde e recupera a permissão", async () => {
      mkdirSync(em("Fechada"));
      writeFileSync(em("Fechada/Interna.md"), "dentro\n");
      writeFileSync(em("Trancada.md"), "fora\n");
      const ver = async () => (await abrir("areaIds")).linhas.filter((l) => /^(ids|cadernos)/.test(l)).join(" · ");
      const a = await ver();
      chmodSync(em("Trancada.md"), 0);
      chmodSync(em("Fechada"), 0);
      const b = await ver();
      chmodSync(em("Fechada"), 0o700);
      chmodSync(em("Trancada.md"), 0o600);
      const c = await ver();
      conferir(a.includes("Trancada=") && a.includes("Interna=") && a === b && b === c, `mesmo identificador sem e com permissão: ${a === b} ${b === c}`);
    });
    await fase("nota bloqueada no Finder e pasta só de leitura", async () => {
      writeFileSync(em("Travada.md"), "original\n");
      mkdirSync(em("Protegida"));
      writeFileSync(em("Protegida/SoLeitura.md"), "original\n");
      exec("chflags", ["uchg", em("Travada.md")]);
      chmodSync(em("Protegida"), 0o555);
      const { linhas } = await abrir("areaTravada");
      const sobras = (onde: string) => readdirSync(onde).filter((n) => /^\.(saving|deleting)-/.test(n));
      nota(`disco ${JSON.stringify(readFileSync(em("Travada.md"), "utf8"))} ${JSON.stringify(readFileSync(em("Protegida/SoLeitura.md"), "utf8"))}`);
      conferir(sobras(pasta).length === 0, `nota bloqueada não deixa temporário para trás: ${sobras(pasta).length}`);
      conferir(readFileSync(em("Travada.md"), "utf8") === "original\n", "nota bloqueada não é trocada");
      const respostas = linhas.filter((l) => l.startsWith("outra nota responde"));
      conferir(respostas.length === 2 && respostas.every((l) => /\d+$/.test(l)), `as outras notas seguem abrindo: ${respostas.join(" | ")}`);
      for (const n of sobras(pasta)) exec("chflags", ["nouchg", em(n)]);
      exec("chflags", ["nouchg", em("Travada.md")]);
      chmodSync(em("Protegida"), 0o700);
      await abrir("areaDestravada");
      const tudo = (readdirSync(pasta, { recursive: true }) as string[]).filter((n) => /Travada|SoLeitura/.test(n)).map((n) => `${n}: ${readFileSync(em(n), "utf8")}`).join(" | ");
      conferir(tudo.includes("Travada com texto novo") && tudo.includes("SoLeitura com texto novo"), `o texto digitado chega depois de liberar: ${JSON.stringify(tudo)}`);
    });
    await fase("disco externo que some e volta", async () => {
      const copia = join(dir, "disco", nome);
      mkdirSync(join(dir, "disco"));
      cpSync(app, copia, { recursive: true, verbatimSymlinks: true });
      const plist = join(copia, "Contents/Info.plist");
      const id = exec("plutil", ["-extract", "CFBundleIdentifier", "raw", plist]).replace(/\.prova$/, ".disco.prova");
      exec("plutil", ["-replace", "CFBundleIdentifier", "-string", id, plist]);
      exec("bash", ["apps/mac/scripts/assinar.sh", copia, id, "apps/mac/local/janela.plist"]);
      const bin = join(copia, "Contents/MacOS/AppLocal");
      for (const n of ["Um", "Dois"])
        exec("hdiutil", ["create", "-size", "30m", "-fs", "APFS", "-volname", `Prova${n}`, join(dir, `${n}.dmg`)]);
      const por = (n: string) => exec("hdiutil", ["attach", "-nobrowse", join(dir, `${n}.dmg`)]);
      const tirar = (n: string) => exec("hdiutil", ["detach", "-force", `/Volumes/Prova${n}`]);
      por("Um");
      const noDisco = "/Volumes/ProvaUm/Notas";
      mkdirSync(noDisco);
      const dev = () => lstatSync(noDisco).dev;
      const d1 = dev();
      const passo = await escolher(copia, noDisco);
      nota(passo.slice(-200));
      const estado = async (q: string) => {
        const { linhas } = await abrir("areaEstado", undefined, bin);
        const e = linhas.find((l) => l.startsWith("estado")) ?? "";
        nota(`${q}: ${e}`);
        return e;
      };
      conferir((await estado("disco presente")).includes("disponivel"), "disco externo aceito");
      tirar("Um");
      conferir((await estado("disco fora")).includes("ausente"), "disco fora é avisado como ausente");
      conferir(!existsSync("/Volumes/ProvaUm"), "nada criado em /Volumes");
      por("Um");
      nota(`número do disco ${d1} → ${dev()}`);
      await estado("disco de volta no mesmo lugar");
      tirar("Um");
      por("Dois");
      por("Um");
      const d3 = dev();
      const volta = await estado("disco de volta depois de outro");
      conferir(volta.includes("disponivel"), `disco volta a ser reconhecido quando o sistema muda o número dele (${d1} → ${d3})`);
      tirar("Um");
      tirar("Dois");
    });
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from([...log, "", `FALHAS: ${falhas.length}`, ...falhas].join("\n")),
    });
  }
  expect(falhas.length, falhas.join("\n").slice(0, 3000)).toBe(0);
});
