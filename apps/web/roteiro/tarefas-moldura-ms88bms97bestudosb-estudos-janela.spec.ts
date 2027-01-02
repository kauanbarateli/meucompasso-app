// capturas: ms88bms97bestudosb --project=memoria --data-de-hoje
/** Janela montada em pasta isolada no Mac de prova. A ponte de ensaio executa
 * o roteiro na mesma página que a pessoa usa. Cada abertura é um processo novo. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const saida = join(raiz, "test-results/fidelidade/estudos");
const executar = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 860_000, input }).trim();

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
  const action = async (name,scope="main") => {
    // A lista muda antes de a janela que a salvou sair. O clique programático
    // não pode atravessar o diálogo e abrir outra janela durante o fechamento.
    if (scope==="main") await wait(()=>!one("dialog[open]"),"fechar antes de "+name);
    await click(await wait(() => named(name,scope),name));
  };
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
  const subject="Gravura em madeira", course="Oficina de gravura";
  const loaded = async () => {
    await wait(() => one("#estudos h1")?.textContent===course,course);
    await wait(() => all(".estudos-aulas li").length===3,"três aulas");
  };
  const openCourse=async () => {
    await action("Abrir curso "+course);
    await loaded();
    signal("curso editado, matéria e três aulas");
  };
  const top=async () => {
    await wait(()=>!one("dialog[open]"),"fechar");
    one("#estudos").scrollTop=0;
    await pause(300);
  };
  const close = async () => {
    await wait(() => !one("dialog[open]"),"último diálogo");
    await pause(360);
    signal("encerrar");
    await pause(13000);
    throw Error("Não encerrou");
  };
  await menu("estudos");
  if(mode==="photoCreate") {
    await action("Novo curso");
    await fill("curso","Gravura");
    await photo("novo");
    await confirm("Criar");
    await action("Renomear curso");
    await fill("nome",course);
    await confirm("Salvar");
    await wait(()=>one("#estudos h1")?.textContent===course,"renomear");
    await action("Nova matéria");
    await fill("materia",subject);
    await fill("assunto","Matrizes e impressão");
    await confirm("Salvar");
    await action("Adicionar aulas a "+subject);
    await fill("quantidade","3");
    await confirm("Adicionar");
    await loaded();
    await action("Criar plano");
    const exam = new Date();
    exam.setDate(exam.getDate()+14);
    await fill("prova",[exam.getFullYear(),String(exam.getMonth()+1).padStart(2,"0"),String(exam.getDate()).padStart(2,"0")].join("-"));
    await confirm("Ver prévia");
    await wait(()=>named("Adicionar à Agenda","dialog[open]"),"plano calculado");
    await photo("previa");
    await confirm("Adicionar à Agenda");
    await wait(()=>named("Ver plano","main"),"plano guardado");
    await top();
    await photo("curso");
    signal("curso criado e renomeado, plano aceito");
    return close();
  }
  if(mode==="photoRead"){
    await wait(()=>named("Abrir curso "+course,"main"),"curso reaberto");
    await photo("inicio");
    await openCourse();
    await wait(()=>named("Ver plano","main"),"plano após reabrir");
    await action("Excluir curso");
    await wait(()=>one("dialog[open]")?.innerText.includes("não recupera o plano"),"efeito no plano");
    await photo("excluir");
    await confirm("Excluir curso");
    await wait(()=>one("#estudos")?.innerText.includes("Curso movido"),"excluir");
    signal("plano preservado ao reabrir e excluído com o curso");
    return close();
  }
  if(mode==="photoRestore"){
    await action("Excluídas");
    await wait(()=>named("Restaurar "+course,"main"),"curso excluído");
    await photo("excluidas");
    await action("Restaurar "+course);
    await wait(()=>one("#estudos")?.innerText.includes("Nenhum curso excluído."),"restaurar");
    await action("Estudos");
    await openCourse();
    signal("curso restaurado");
    return close();
  }
  if(mode==="photoFinal"){
    await openCourse();
    await wait(()=>named("Criar plano","main"),"o plano removido não volta com o curso");
    await top();
    await photo("restaurado");
    signal("restauração confirmada depois de reabrir o app");
    return mode;
  }
  throw Error("modo desconhecido");
} };
`;

test("Curso, aulas, plano e restauração após encerrar o app", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms88b")
  ) {
    throw Error("Exige a máquina descartável da prova de Estudos");
  }
  const dir = mkdtempSync(join(temp, "estudos-"));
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
      expect(lines).toContain(mode === "photoFinal" ? "OK photoFinal" : "encerrar");
    }
    await abrir("photoCreate");
    await abrir("photoRead");
    await abrir("photoRestore");
    await abrir("photoFinal");
    expect(readdirSync(saida).filter((f) => f.endsWith(".png"))).toHaveLength(14);
    log.push("OK quatro aberturas e 14 capturas");
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
});
