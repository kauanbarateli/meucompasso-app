// capturas: ms87bentrega --project=safari --data-de-hoje
import { execFileSync, spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,


  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const saida = join(raiz, "test-results/fidelidade/habitos");
const executar = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 300_000, input }).trim();

// Limita a foto à janela do processo criado pelo teste e pede uma saída normal.
// A espera da resposta da página fica a cargo do app.
const auxiliar = `
#import <Cocoa/Cocoa.h>
int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc != 3) return 1;
    pid_t pid = atoi(argv[1]);
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if (pid <= 1 || ![app.bundleIdentifier hasSuffix:@".prova"]) return 2;
    if (!strcmp(argv[2], "sair")) return [app terminate] ? 0 : 3;
    NSArray *windows = (__bridge NSArray *)CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
    for (NSDictionary *w in windows) {
      if ([w[@"kCGWindowOwnerPID"] intValue] == pid && [w[@"kCGWindowLayer"] intValue] == 0) {
        printf("%u", [w[@"kCGWindowNumber"] unsignedIntValue]);
        return 0;
      }
    }
    return 4;
  }
}
`;

const roteiro = "// No pacote .prova, o ponto de entrada de roteiros de uma área se chama NoteProof.\nconst NoteProof = { async run(mode) {\n  const signal = text => window.webkit.messageHandlers.prova.postMessage(text);\n  const get = selector => document.querySelector(selector);\n  const all = selector => Array.from(document.querySelectorAll(selector));\n  const body = () => get(\"#habitos\")?.textContent ?? \"\";\n  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));\n  const wait = async (predicate, label) => {\n    for (let i = 0; i < 250; i++) {\n      const found = predicate();\n      if (found) return found;\n      await delay(40);\n    }\n    throw Error(\"Espera por \" + label + \" / \" + body().slice(0,190));\n  };\n  const click = async selector => (await wait(() => get(selector), selector)).click();\n  const command = async name => {\n    const action = await wait(() => all(\"dialog[open] button\").find(e => e.textContent.trim() === name && !e.disabled),name);\n    action.click();\n    await wait(() => !get(\"dialog[open]\"), \"fim de \" + name);\n  };\n  const picture = async name => {\n    if (/sincroniz|aparelho|fila|login|internet|conexão/i.test(body())) throw Error(\"Aviso indevido\");\n    for (const theme of [\"claro\",\"grafite\"]) {\n      document.documentElement.dataset.mcTheme = theme;\n      const main = get(\"#habitos\");\n      main.scrollTop = 0;\n      await document.fonts.ready;\n      await Promise.all(all(\"#habitos img\").map(image=>image.decode()));\n      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));\n      if (main.scrollWidth > main.clientWidth + 1) throw Error(\"Largura do painel\");\n      await delay(420);\n      signal(\"foto \" + name + \"-\" + theme);\n      await delay(1350);\n    }\n  };\n  const edit = name => 'button[aria-label=\"' + name + ': editar\"]';\n  const today = name => 'button.habito-caixa[aria-label^=\"' + name + ',\"][aria-label$=\", hoje\"]';\n  const add = async (name, previous) => {\n    await click(previous ? edit(previous) : '[data-comando=\"habitos.novo\"]');\n    const field = await wait(() => get('dialog[open] input[id$=\"-nome\"]'), \"nome\");\n    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,\"value\").set.call(field,name);\n    field.dispatchEvent(new Event(\"input\",{bubbles:true}));\n    await delay(200);\n    if(previous) await picture(\"editar\");\n    await command(\"Salvar\");\n    await wait(() => get(edit(name)), name);\n  };\n  const mark = async (name, next) => {\n    await click(today(name));\n    await wait(() => get(today(name))?.getAttribute(\"aria-pressed\") === String(next), \"dia\");\n    await click('button[aria-label=\"Dispensar confirmação\"]');\n    await delay(500);\n    if (get('#habitos [role=\"alert\"]')) throw Error(\"Gravação da marca\");\n  };\n  const walk = \"Caminhar no parque\";\n  const book = \"Ler por 20 minutos\";\n  const songs = \"Praticar violão\";\n  const plants = \"Regar as plantas\";\n  const avatar = 'button[aria-label=\"Personagem\"]';\n  await click('a[href=\"#habitos\"]');\n  if (mode === \"areaHabitos\") {\n    await wait(()=>get('.habito-amigo img[alt=\"Personagem acenando\"]'),\"primeiro acesso\");\n    if(all('[data-comando=\"habitos.novo\"]').length !== 1) throw Error(\"Primeiro convite\");\n    await picture(\"inicio\");\n    await add(\"Caminhar\");\n    await add(walk, \"Caminhar\");\n    await mark(walk,true);\n    await mark(walk,false);\n    await click(edit(walk));\n    await command(\"Pausar\");\n    await wait(()=>body().includes(\"Pausado\") && !get(today(walk)),\"pausa\");\n    await picture(\"pausa\");\n    await click(edit(walk));\n    await command(\"Retomar\");\n    await wait(()=>get(today(walk)),\"retomada\");\n    await click(edit(walk));\n    await command(\"Arquivar\");\n    await wait(()=>get(\".habito-arquivado-nome\") && !get(edit(walk)), \"arquivo\");\n    signal(\"criou editou marcou desmarcou pausou retomou arquivou\");\n  } else if (mode === \"areaRetomar\") {\n    await click('button[aria-label=\"Desarquivar ' + walk + '\"]');\n    await wait(()=>get(today(walk)), \"desarquivamento\");\n    if(get(today(walk)).getAttribute(\"aria-pressed\") !== \"false\") throw Error(\"Dia desmarcado\");\n    await click(avatar);\n    await click('dialog[open] input[value=\"cachos\"]');\n    await click('dialog[open] input[value=\"anil\"]');\n    await click('dialog[open] input[value=\"redondos\"]');\n    await picture(\"personagem\");\n    await command(\"Salvar visual\");\n    await add(book);\n    await add(songs);\n    await add(plants);\n    await mark(walk,true);\n    await mark(book,true);\n    await wait(()=>get('.habito-amigo img[alt=\"Personagem radiante\"]'), \"reação\");\n    signal(\"releu arquivo desarquivou e marcou dois hábitos hoje\");\n  } else if(mode === \"areaReabrirHabitos\") {\n    await wait(()=>get('.habito-amigo img[alt=\"Personagem radiante\"]'), \"personagem e marcas\");\n    for(const name of [walk, book, songs, plants]){\n      if(get(today(name))?.getAttribute(\"aria-pressed\") !== String(name===walk || name===book)) throw Error(\"Reabertura \" + name);\n    }\n    await picture(\"semana\");\n    await click(avatar);\n    for(const choice of [\"cachos\",\"anil\",\"redondos\"])\n      await wait(()=>get('dialog[open] input[value=\"'+choice+'\"]:checked'), choice);\n    signal(\"reabriu com quatro hábitos duas marcas e visual escolhido\");\n  } else throw Error(\"Modo desconhecido\");\n  return mode;\n}};\n";
test("Hábitos na janela local, arquivo e marcas depois de reabrir", async () => {
  test.setTimeout(600_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms87b")
  ) {
    throw Error("Exige a máquina descartável da prova de Hábitos");
  }
  const dir = mkdtempSync(join(temp, "habitos-"));
  const pedido = join(dir, "janela");
  const log: string[] = [];
  try {
    mkdirSync(saida, { recursive: true });
    mkdirSync(join(dir, "roteiro"));
    writeFileSync(join(dir, "roteiro/note-area.js"), roteiro);
    executar(
      "xcrun",
      [
        "clang",
        "-framework",
        "Cocoa",
        "-framework",
        "CoreGraphics",
        "-x",
        "objective-c",
        "-",
        "-o",
        pedido,
      ],
      auxiliar,
    );
    executar("pnpm", [
      "--filter",
      "@app/mac",
      "exec",
      "vite",
      "build",
      "--config",
      "vite.local.ts",
    ]);
    executar("bash", ["apps/mac/local/montar.sh", dir, "1", "prova"]);
    const name = readdirSync(join(dir, "prova")).find((item) => item.endsWith(".app"));
    if (!name) throw Error("Não montou a janela de prova");
    const app = join(dir, "prova", name);
    const binary = join(app, "Contents/MacOS/AppLocal");
    async function abrir(mode: string) {
      const child = spawn(binary, [mode, "0"], { cwd: raiz, timeout: 65_000 });
      const ended = new Promise((ok, fail) => {
        child.once("error", fail);
        child.once("close", ok);
      });
      const pid = String(child.pid);
      child.stderr.resume();
      const lines: string[] = [];
      for await (const line of createInterface({ input: child.stdout })) {
        if (line === "ponte" || line === "disco respondeu") continue;
        lines.push(line);
        log.push(`${mode} ${line}`);
        if (/^foto [a-z-]+$/.test(line)) {
          const id = executar(pedido, [pid, "janela"]);
          if (!/^[1-9]\d*$/.test(id)) throw Error("Janela de prova ausente");
          executar("/usr/sbin/screencapture", [
            "-x",
            "-o",
            `-l${id}`,
            join(saida, `${line.slice(5)}.png`),
          ]);
        }

      }
      expect(await ended,lines.join(" ")).toBe(0);
      expect(lines).toContain(`OK ${mode}`);
    }
    await abrir("areaHabitos");
    await abrir("areaRetomar");
    await abrir("areaReabrirHabitos");
    expect(readdirSync(saida).filter(f=>f.endsWith(".png"))).toHaveLength(10);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
});
