// capturas: ms9091b-ms96c --project=memoria --data-de-hoje
/** Janela montada em pasta isolada no Mac de prova. A ponte de ensaio executa
 * o roteiro na mesma página que a pessoa usa. Cada abertura é um processo novo. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const saida = join(raiz, "test-results/fidelidade/panorama");
const executar = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 860_000, input }).trim();

// Limita a foto à janela do processo criado pelo teste e pede uma saída normal.
// A espera da resposta da página fica a cargo do app.
const auxiliar = `
#import <Cocoa/Cocoa.h>
#import <Carbon/Carbon.h>
int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc != 3) return 1;
    if (!strcmp(argv[2], "ocupar")) {
      [NSApplication sharedApplication];
      EventHotKeyRef ref = NULL;
      EventHotKeyID key = {0x54455354, 1};
      if (RegisterEventHotKey(kVK_ANSI_C, controlKey | optionKey, key,
          GetApplicationEventTarget(), kEventHotKeyExclusive, &ref) != noErr) return 5;
      puts("ocupado");
      fflush(stdout);
      getchar();
      UnregisterEventHotKey(ref);
      return 0;
    }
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

const roteiro = `
const PhotoProof = { async run(mode) {
  const signal = value => window.webkit.messageHandlers.prova.postMessage(value);
  const pause = ms => new Promise(r => setTimeout(r,ms));
  const all = s => [...document.querySelectorAll(s)].filter(el => el.getClientRects().length);
  const one = s => all(s)[0];
  const wait = async (fn,label) => {
    for (let i=0;i<240;i++) {
      const value = fn();
      if (value) return value;
      await pause(45);
    }
    throw Error("Espera por " + label + " / " + (one("dialog[open]") || one("main") || document.body).innerText.slice(-510));
  };
  const get = s => wait(() => one(s),s);
  const click = async el => {
    el.scrollIntoView({block:"nearest",behavior:"instant"});
    el.focus({preventScroll:true});
    el.click();
    await pause(100);
  };
  const named = (name,scope) => all(scope+" button").find(b => !b.disabled && b.getAttribute("aria-disabled")!=="true" && (b.getAttribute("aria-label") || b.textContent).trim() === name);
  const action = async (name,scope="main") => click(await wait(() => named(name,scope),name));
  const confirm = name => action(name,"dialog[open]");
  const menu = async area => {
    await wait(() => !one("dialog[open]"),"fechar diálogo");
    const a = await wait(() => document.querySelector('aside a[href="#'+area+'"]'),area);
    a.click();
    await get("#"+area+" h1");
  };
  const fill = async (suffix,text) => {
    const el = await wait(() => all("dialog[open]").at(-1)?.querySelector('[id$="-'+suffix+'"]'),suffix);
    el.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,text);
    el.dispatchEvent(new Event("input",{bubbles:true}));
    el.dispatchEvent(new Event("change",{bubbles:true}));
    await pause(90);
    if (el.value!==text) throw Error("Campo "+suffix);
  };
  const photo = async (name) => {
    for(const theme of ["claro","grafite"]) {
      document.documentElement.dataset.mcTheme = theme;
      await document.fonts.ready;
      await pause(410);
      if (one("main").scrollWidth > one("main").clientWidth+2) throw Error("Largura em "+name);
      signal("foto "+name+"-"+theme);
      await pause(1300);
    }
  };
  const title="Revisar a cartografia da baía", second="Amostras de papel";
  const includes = text => wait(()=>one("dialog[open]")?.innerText.includes(text),text);
  const quick = async () => {
    await action("Capturar","#painel");
    await get("#quick-text");
  };
  const noDialog = () => wait(()=>!one("dialog[open]"),"fechar");
  const leave = async () => { await confirm("Fechar"); await noDialog(); };
  const close = async () => {
    await noDialog();
    await pause(360);
    signal("encerrar");
    await pause(13000);
    throw Error("Não encerrou");
  };
  const blocks = () => all(".overview-grid > div").map(e=>e.dataset.block).join(",");
  const arranged = () => wait(()=>blocks()==="agenda,tarefas,projetos,habitos,notas,biblioteca,financas","ordem e bloco oculto");
  const result = () => wait(()=>all(".busca-linha").find(b=>b.textContent.includes(title)),title);
  const converted = async () => {
    await confirm("Converter");
    await get(".quick select");
    await confirm("Converter");
    await includes("Desfazer conversão");
  };
  await menu("painel");
  if(mode==="photoCreate"){
    await wait(()=>blocks()==="tarefas,agenda,projetos,habitos,estudos,notas,biblioteca,financas","oito blocos");
    await photo("painel");
    await quick();
    await fill("text","Cartografia");
    await confirm("Guardar");
    await includes("Cartografia");
    await confirm("Editar");
    await fill("text",title);
    await confirm("Salvar");
    await includes(title);
    await photo("captura");
    await converted();
    await photo("convertida");
    await confirm("Desfazer conversão");
    await includes("Conversão desfeita.");
    await converted();
    await fill("text",second);
    await confirm("Guardar");
    await includes(second);
    await confirm("Excluir");
    await confirm("Excluídas");
    await includes(second);
    await leave();
    signal("capturou, editou, converteu, desfez, reconverteu e excluiu a segunda");
    await action("Organizar Painel","#painel");
    await confirm("Subir Agenda");
    const check=await wait(()=>all("dialog label").find(e=>e.textContent==="Estudos")?.querySelector("input"),"Estudos");
    await click(check);
    await photo("ordem");
    await confirm("Salvar");
    await noDialog();
    await arranged();
    return close();
  }
  await arranged();
  signal("ordem e bloco oculto preservados");
  if(mode==="photoRead"){
    await action("Buscar","#painel");
    await fill("campo","baia");
    await result();
    await photo("busca");
    await click(await result());
    await wait(()=>one(".tarefa-titulo textarea")?.value===title,"tarefa aberta pela busca");
    await photo("original");
    await leave();
    signal("busca sem acento abriu o original");
    await menu("painel");
    await quick();
    await confirm("Excluídas");
    await includes(second);
    await photo("excluidas");
    await confirm("Restaurar");
    await includes("Nenhuma captura excluída.");
    await confirm("Pendentes");
    await includes(second);
    await leave();
    return close();
  }
  if(mode==="photoRestore"){
    await quick();
    await includes(second);
    signal("captura restaurada persistiu");
    await confirm("Excluir");
    await confirm("Excluídas");
    await includes(second);
    await confirm("Esvaziar");
    await includes("Não tem volta.");
    await photo("confirmacao");
    await confirm("Cancelar");
    await includes(second);
    await confirm("Esvaziar");
    await includes("Não tem volta.");
    await confirm("Esvaziar");
    await includes("Nenhuma captura excluída.");
    await leave();
    return close();
  }
  if(mode==="photoFinal"){
    await quick();
    await confirm("Excluídas");
    await includes("Nenhuma captura excluída.");
    await confirm("Convertidas");
    await includes(title);
    await leave();
    await action("Buscar","#painel");
    await result();
    await photo("recentes");
    signal("excluídas vazias, conversão e recente preservados na quarta abertura");
    return mode;
  }
  throw Error("modo desconhecido");
} };

`;

test("Captura, busca e preferências do Painel em quatro aberturas", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !/^provas\/capturas-ms(9091b|90c)/.test(process.env.GITHUB_REF_NAME ?? "")
  ) {
    throw Error("Exige a máquina descartável da prova de captura");
  }
  const dir = mkdtempSync(join(temp, "panorama-"));
  const pedido = join(dir, "janela");
  const log: string[] = [];
  try {
    mkdirSync(saida, { recursive: true });
    mkdirSync(join(dir, "roteiro"));
    writeFileSync(join(dir, "roteiro/photos.js"), roteiro);
    executar(
      "xcrun",
      [
        "clang",
        "-framework",
        "Cocoa",
        "-framework",
        "CoreGraphics",
        "-framework",
        "Carbon",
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
    // O modo de prova exige este recurso, mas o roteiro não acessa fotos.
    writeFileSync(join(dir, "sintetica.jpg"), "");
    executar("bash", ["apps/mac/local/montar.sh", dir, "1", "prova"]);
    const name = readdirSync(join(dir, "prova")).find((item) => item.endsWith(".app"));
    if (!name) throw Error("Não montou a janela de prova");
    const app = join(dir, "prova", name);
    const binary = join(app, "Contents/MacOS/AppLocal");
    async function abrir(mode: string) {
      const child = spawn(binary, [mode, "0"], { cwd: raiz, timeout: 100_000 });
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
        const panel = /^painel (claro|grafite) ([1-9]\d*)$/.exec(line);
        if (panel)
          executar("/usr/sbin/screencapture", [
            "-x",
            "-o",
            `-l${panel[2]}`,
            join(saida, `atalho-${panel[1]}.png`),
          ]);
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
        if (line === "encerrar") executar(pedido, [pid, "sair"]);
      }
      expect(await ended, lines.join(" ")).toBe(0);
      const finished = mode === "photoFinal" || mode.startsWith("capture");
      expect(lines).toContain(finished ? `OK ${mode}` : "encerrar");
    }
    await abrir("photoCreate");
    await abrir("photoRead");
    await abrir("photoRestore");
    await abrir("photoFinal");
    expect(readdirSync(saida).filter((f) => f.endsWith(".png"))).toHaveLength(18);
    log.push("OK quatro aberturas e 18 capturas");
    await abrir("captureCreate");
    const rival = spawn(pedido, ["0", "ocupar"], { timeout: 120_000 });
    const done = new Promise((resolve) => rival.once("close", resolve));
    try {
      const ready = await createInterface({ input: rival.stdout })[Symbol.asyncIterator]().next();
      expect(ready.value).toBe("ocupado");
      await abrir("captureRead");
    } finally {
      rival.stdin.end();
      await done;
    }
    await abrir("captureOff");
    expect(readdirSync(saida).filter((f) => f.endsWith(".png"))).toHaveLength(21);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
});

