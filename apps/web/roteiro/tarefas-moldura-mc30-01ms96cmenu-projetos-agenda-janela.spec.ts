// capturas: mc30-01ms96cmenu --project=memoria --project=safari --data-de-hoje
/** Percurso da janela de produção, no Mac descartável do GitHub. Somente o
 * seletor de foto usa um arquivo sintético no lugar do painel nativo. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const saida = join(raiz, "test-results/fidelidade/projetos-agenda");
const executar = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 540_000, input }).trim();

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
  const project = "Atlas da costa", task = "Desenhar a enseada", event = "Caderno de campo";
  const cover = () => wait(() => {
    const img = one('.projetos-pasta-capa img[src^="/api/v1/fotos/"]');
    return img && img.naturalWidth===1000 && img.naturalHeight===800 && img;
  }, "imagem local de 1000 por 800");
  const linked = () => wait(() => named(task,"#projetos"),"tarefa no projeto");
  const item = title => '.agenda-grade [aria-label^="'+title+',"]';
  const schedule = async () => {
    const block = await get(item(task));
    const meeting = await get(item(event));
    if (!block.ariaLabel.includes("11:00") || !meeting.ariaLabel.includes("14:00"))
      throw Error("Horários incorretos");
    meeting.scrollIntoView({block:"center",behavior:"instant"});
    signal("reserva e evento nos horários escolhidos");
  };
  const close = async () => {
    await wait(() => !one("dialog[open]"),"último diálogo");
    await pause(360);
    signal("encerrar");
    await pause(13000);
    throw Error("Não encerrou");
  };
  if(mode==="photoCreate") {
    await menu("projetos");
    await action("Novo projeto");
    await fill("nome",project);
    await fill("descricao","Estudo das formas da maré.");
    await confirm("Baleia");
    await confirm("Salvar");
    await get('#projetos [data-cena="baleia"]');
    await action("Escolher capa");
    await confirm("Escolher foto");
    await get(".recorte-previa img");
    await photo("recorte");
    await confirm("Aplicar recorte");
    await cover();
    signal("foto no lugar da gravura");
    await action("Nova tarefa");
    await fill("titulo",task);
    await confirm("Salvar");
    await click(await linked());
    await confirm("Reservar tempo");
    await fill("hora","11:00");
    await fill("duracao","60");
    if (one('dialog[open] input[name="time"]')?.value!=="11:00" || one('.tarefa-lateral input[id$="-hora"]')?.value)
      throw Error("O horário deve ficar só na reserva");
    await photo("reserva");
    await confirm("Reservar horário");
    await wait(() => document.body.innerText.includes("Horário reservado."),"reserva");
    await wait(() => all("dialog[open]").length===1,"detalhe da tarefa");
    await confirm("Fechar");
    await menu("agenda");
    await get(item(task));
    await action("Novo evento");
    await fill("titulo",event);
    await confirm("Mais opções");
    await fill("repeticao","daily");
    await fill("horario","14:00");
    await photo("repeticao");
    await confirm("Salvar compromisso");
    await schedule();
    return close();
  }
  if(mode==="photoRead" || mode==="photoFinal") {
    await menu("painel");
    await cover();
    const titles = () => all(".agenda-proximos .agenda-compromisso").filter(el=>el.textContent.includes(event));
    await wait(() => titles().length>=2,"repetições no Painel");
    signal("Painel com a capa e pelo menos dois dias da série");
    if (mode==="photoRead") await photo("painel");
    await action("Abrir projeto "+project);
    await cover();
    await linked();
    signal("capa e tarefa do projeto após reabrir");
    if (mode==="photoRead") await photo("projeto");
    await menu("agenda");
    await schedule();
    if (mode==="photoRead") await photo("agenda");
    if (mode==="photoFinal") {
      await click(await get(item(task)));
      await confirm("Abrir tarefa");
      await wait(() => all("dialog[open] input,dialog[open] textarea").some(el=>el.value===task),"tarefa pela reserva");
      await get('dialog[open] button');
      await wait(() => named("Ver projeto","dialog[open]"),"projeto no detalhe");
      await photo("tarefa");
      await confirm("Fechar");
      await schedule();
      signal("vínculos ativos após restaurar e reabrir");
      return mode;
    }
    await click(await get(item(event)));
    await confirm("Excluir");
    await wait(() => all('.agenda-escopo input[name="escopo"]').length===2,"escopo da série");
    const radio = all('.agenda-escopo input[name="escopo"]')[1];
    await click(radio);
    if (!radio.checked) throw Error("Não marcou a série inteira");
    await confirm("Excluir compromisso");
    await wait(() => !one(item(event)) && one(item(task)),"série fora da grade");
    await menu("projetos");
    await action("Abrir projeto "+project);
    await action("Excluir");
    await confirm("Excluir");
    await wait(() => named("Excluídas","#projetos") && !named("Abrir projeto "+project,"#projetos"),"projeto fora da lista");
    signal("projeto e série excluídos");
    return close();
  }
  if(mode==="photoRestore") {
    await menu("projetos");
    await action("Excluídas");
    await wait(() => named("Restaurar "+project,"#projetos"),"projeto excluído");
    await photo("projeto-excluido");
    await action("Restaurar "+project);
    await wait(() => document.body.innerText.includes("Nenhum projeto excluído."),"restaurar projeto");
    await action("Todos os projetos");
    await action("Abrir projeto "+project);
    await linked();
    await cover();
    await menu("agenda");
    await get(item(task));
    if (one(item(event))) throw Error("Série ainda presente");
    await action("Excluídas");
    await wait(() => named("Restaurar "+event,"#agenda"),"evento excluído");
    await photo("evento-excluido");
    await action("Restaurar "+event);
    await wait(() => document.body.innerText.includes("Nenhum evento excluído."),"restaurar série");
    await action("Voltar à agenda");
    await schedule();
    signal("projeto com foto, tarefa e série restaurados");
    return close();
  }
  throw Error("modo desconhecido");
} };
`;

test("Projeto, tarefa, reserva, série e restauração após encerrar o app", async () => {
  test.setTimeout(880_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms8689c")
  ) {
    throw Error("Exige a máquina descartável da prova de Projetos e Agenda");
  }
  const dir = mkdtempSync(join(temp, "agenda-"));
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
    const photo = join(dir, "sintetica.jpg");
    executar("swiftc", [
      "-O",
      "apps/mac/local/Provas/SyntheticPhoto.swift",
      "-o",
      join(dir, "sample"),
    ]);
    executar(join(dir, "sample"), [photo]);
    const original = readFileSync(photo);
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
      expect(original.equals(readFileSync(join(app, "Contents/Resources/sintetica.jpg")))).toBe(
        true,
      );
    }
    await abrir("photoCreate");
    await abrir("photoRead");
    await abrir("photoRestore");
    await abrir("photoFinal");
    expect(readdirSync(saida).filter((f) => f.endsWith(".png"))).toHaveLength(18);
    log.push("OK imagem original intacta e 18 capturas");
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
});

