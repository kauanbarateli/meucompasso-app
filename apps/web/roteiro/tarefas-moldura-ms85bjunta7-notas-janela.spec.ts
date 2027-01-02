// capturas: ms85bjunta7 --project=memoria --data-de-hoje
/**
 * Mac descartável do GitHub, após juntar os ramos da ponte e de Notas.
 * O pacote .prova já aceita um roteiro em note-area.js. A página é a de produção.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const saida = join(raiz, "test-results/fidelidade/notas");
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

const roteiro = `
const NoteProof = { async run(mode) {
  const signal = value => window.webkit.messageHandlers.prova.postMessage(value);
  const get = selector => document.querySelector(selector);
  const body = () => get("#notas")?.textContent ?? "";
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const wait = async (match, label) => {
    for (let i=0; i<300; i++) {
      const elem = match();
      if (elem) return elem;
      await pause(40);
    }
    throw Error("Espera por " + label);
  };
  const card = title => wait(() => Array.from(document.querySelectorAll(".notas-cartao"))
    .find(el => el.querySelector(".notas-cartao-titulo")?.textContent.trim() === title), title);
  const editor = () => get('#notas [aria-label="Texto da nota"][contenteditable="true"]');
  const photo = async name => {
    if (/30 dias|Comparar vers/i.test(body())) throw Error("Texto do site na tela local");
    for (const theme of ["claro","grafite"]) {
      document.documentElement.dataset.mcTheme = theme;
      get("#notas").scrollTop = 0;
      await document.fonts.ready;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      await pause(350);
      signal("foto " + name + "-" + theme);
      await pause(1300);
    }
  };
  const write = async text => {
    const field = editor();
    field.focus();
    const selection = getSelection();
    selection.selectAllChildren(field);
    if (!document.execCommand("insertText", false, text)) throw Error("Edição recusada");
    await wait(() => editor()?.textContent.includes(text) &&
      get(".nota-situacao")?.textContent.includes("Salvando"), "rascunho pendente");
  };
  (await wait(() => get('a[href="#notas"]'), "menu")).click();
  if (mode === "areaStart" || mode === "areaLost") {
    const lost = mode === "areaLost";
    await wait(() => body().includes(lost ? "não foi encontrada" : "Onde guardar"), mode);
    if (get(".notas-cartao") || body().includes("Nenhuma nota aqui")) throw Error("Lista indevida");
    await photo(lost ? "ausente" : "inicio");
    return mode;
  }
  if (mode === "areaWrite" || mode === "areaRead") {
    (await card("Percurso")).click();
    if (mode === "areaRead") {
      await wait(() => editor()?.textContent.includes("Levar o mapa."), "texto após reabrir");
      return mode;
    }
    await wait(() => editor()?.textContent.includes("Levar o guia."), "texto original");
    const save = window.salvarAntesDeFechar;
    if (typeof save !== "function") throw Error("Sem função de saída");
    // Registra se a solicitação nativa chega antes dos cinco segundos. Não simula a resposta.
    window.salvarAntesDeFechar = async () => {
      signal(get(".nota-situacao")?.textContent.includes("Salvando") ? "pendente ao sair" : "sem pendência");
      return await save();
    };
    await write("Levar o mapa.");
    signal("encerrar");
    await pause(13000);
    throw Error("Não encerrou");
  }
  (await card("Passeio")).click();
  await wait(() => editor()?.textContent.includes("Lápis de cor"), "nota");
  await photo("nota");
  signal("editar por fora");
  await wait(() => editor()?.textContent.includes("Pincel macio"), "releitura");
  signal("releu o arquivo");
  await write("Levar a aquarela.");
  signal("editar ao mesmo tempo");
  await wait(() => body().includes("As duas versões foram guardadas") &&
    editor()?.textContent.includes("Encontro na praça."), "aviso e texto de fora");
  await photo("conflito");
  (await card("Paleta: estudo")).click();
  await wait(() => get(".nota-leitura pre")?.textContent.includes("Azul e amarelo"), "prévia");
  if (editor()) throw Error("Editor ativo na prévia");
  await wait(() => !body().includes("As duas versões foram guardadas"), "saída do aviso anterior");
  await photo("leitura");
  Array.from(document.querySelectorAll(".notas-caderno")).find(el => el.textContent.includes("Excluídas")).click();
  await wait(() => get(".notas-excluida")?.textContent.includes("Ensaio"), "excluídas");
  if (get(".nota-leitura") || editor()) throw Error("Nota ativa junto das excluídas");
  await photo("excluidas");
  return mode;
} };
`;

test("Notas no disco, edição por fora e encerramento com o editor pendente", async () => {
  test.setTimeout(600_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms85b")
  ) {
    throw Error("Exige a máquina descartável da prova de Notas");
  }
  const dir = mkdtempSync(join(temp, "notas-"));
  const pasta = join(dir, "Notas");
  const pedido = join(dir, "janela");
  const log: string[] = [];
  const ler = (name: string) => readFileSync(join(pasta, name), "utf8");
  const gravar = (name: string, text: string) => writeFileSync(join(pasta, name), text);
  const nome = "Oficina/Paleta- estudo.md";
  const tabela =
    '---\ntitulo: "Paleta: estudo"\n---\n\n| Cor | Mistura |\n| --- | --- |\n| Verde | Azul e amarelo |\n';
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
        if (line === "editar por fora")
          gravar("Passeio.md", ler("Passeio.md").replace("Pincel", "Pincel macio"));
        if (line === "editar ao mesmo tempo") gravar("Passeio.md", "Encontro na praça.\n");
        if (line === "encerrar") {
          expect(ler("Percurso.md")).toBe("Levar o guia.\n");
          executar(pedido, [pid, "sair"]);
        }
      }
      expect(await ended, lines.join(" ")).toBe(0);
      expect(lines).toContain(mode === "areaWrite" ? "pendente ao sair" : `OK ${mode}`);
    }
    await abrir("areaStart");
    // O sistema concede unicamente a pasta de prova ao pacote .prova.
    mkdirSync(pasta);
    const out = join(dir, "passo.txt");
    executar("open", ["-W", "-n", "-a", app, pasta, "--stdout", out, "--args", "notes1", "0"]);
    expect(readFileSync(out, "utf8")).toContain("OK notes1");
    gravar("Percurso.md", "Levar o guia.\n");
    gravar(
      "Passeio.md",
      "Levar o caderno de campo.\n\n## Materiais\n\n- Papel de algodão\n- Lápis de cor\n- Pincel\n",
    );
    gravar(nome, tabela);
    mkdirSync(join(pasta, ".excluidas"), { recursive: true });
    gravar(".excluidas/Ensaio.md", "Estudar o ritmo das cores.\n");
    await abrir("areaWrite");
    expect(ler("Percurso.md")).toContain("Levar o mapa.");
    await abrir("areaRead");
    await abrir("areaNotes");
    expect(ler("Passeio.md")).toBe("Encontro na praça.\n");
    expect(ler("Passeio (cópia de conflito).md")).toContain("Levar a aquarela.");
    expect(ler(nome)).toBe(tabela);
    log.push("OK textos interno e externo, tabela intacta");
    renameSync(pasta, join(dir, "Movida"));
    await abrir("areaLost");
    expect(readdirSync(saida).filter((f) => f.endsWith(".png"))).toHaveLength(12);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
});
