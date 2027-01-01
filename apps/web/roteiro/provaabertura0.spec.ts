// capturas: provaabertura0 --project=safari
/** Fotografia de prova. Abertura do app intercalada com uma janela vazia de controle. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const log: string[] = [];
const exec = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { cwd: raiz, encoding: "utf8", timeout: 400_000, input }).trim();
const vazio = `
import AppKit
import WebKit
func say(_ s: String) { FileHandle.standardOutput.write(Data((s + "\\n").utf8)) }
final class Files: NSObject, WKURLSchemeHandler {
  func webView(_ v: WKWebView, start t: WKURLSchemeTask) {
    let html = "<!doctype html><meta charset=utf-8><p>vazia</p><script>requestAnimationFrame(()=>requestAnimationFrame(()=>webkit.messageHandlers.pronto.postMessage(1)))</script>"
    let d = Data(html.utf8)
    t.didReceive(URLResponse(url: t.request.url!, mimeType: "text/html", expectedContentLength: d.count, textEncodingName: "utf-8"))
    t.didReceive(d); t.didFinish()
  }
  func webView(_ v: WKWebView, stop t: WKURLSchemeTask) {}
}
final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler {
  var window: NSWindow?
  func applicationDidFinishLaunching(_ n: Notification) {
    say("início")
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .nonPersistent()
    c.setURLSchemeHandler(Files(), forURLScheme: "vazia")
    c.userContentController.add(self, name: "pronto")
    let f = NSRect(x: 0, y: 0, width: 900, height: 600)
    let v = WKWebView(frame: f, configuration: c)
    v.load(URLRequest(url: URL(string: "vazia://app/")!))
    let w = NSWindow(contentRect: f, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    w.contentView = v; w.center(); window = w; w.makeKeyAndOrderFront(nil)
    say("janela aberta")
  }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    say("ponte"); NSApp.terminate(nil)
  }
}
let d = App(); NSApplication.shared.delegate = d
NSApplication.shared.setActivationPolicy(.regular); NSApplication.shared.run()
`;
const meio = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return ((s[(s.length - 1) >> 1] as number) + (s[s.length >> 1] as number)) / 2;
};
const resumo = (v: number[]) =>
  `mediana ${Math.round(meio(v))} · mínimo ${Math.round(Math.min(...v))} · máximo ${Math.round(Math.max(...v))} · n ${v.length}`;

async function medir(binario: string, modo: string) {
  const t0 = performance.now();
  const filho = spawn(binario, [modo, "0"], { cwd: raiz, timeout: 60_000 });
  const fim = new Promise((ok, mal) => {
    filho.once("error", mal);
    filho.once("close", ok);
  });
  filho.stderr.resume();
  let pronto = 0;
  let inicio = 0;
  let primeira = 0;
  const fora: string[] = [];
  createInterface({ input: filho.stdout }).on("line", (linha) => {
    const agora = performance.now() - t0;
    if (linha === "início") inicio = agora;
    if (linha === "ponte") {
      pronto = agora;
      primeira ||= agora;
    } else fora.push(linha);
  });
  const codigo = await fim;
  expect(codigo, `${modo} ${fora.slice(-3)}`).toBe(0);
  expect(pronto).toBeGreaterThan(0);
  return { pronto, inicio, primeira };
}

test("Abertura com janela vazia de controle", async () => {
  test.setTimeout(1_500_000);
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const dir = mkdtempSync(join(temp, "abertura-"));
  try {
    exec("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
    exec("bash", ["apps/mac/local/montar.sh", dir, "1", "prova"]);
    const nome = readdirSync(join(dir, "prova")).find((n) => n.endsWith(".app"));
    if (!nome) throw Error("sem pacote");
    const app = join(dir, "prova", nome, "Contents/MacOS/AppLocal");
    const controle = join(dir, "Vazia.app");
    mkdirSync(join(controle, "Contents/MacOS"), { recursive: true });
    const id = "br.vazia.controle.prova";
    exec("xcrun", ["swiftc", "-O", "-swift-version", "5", "-parse-as-library", "-target", "arm64-apple-macos13.3", "-framework", "AppKit", "-framework", "WebKit", "-", "-o", join(controle, "Contents/MacOS/Vazia")].filter((a) => a !== "-parse-as-library"), vazio);
    const plist = join(controle, "Contents/Info.plist");
    exec("plutil", ["-create", "xml1", plist]);
    for (const [k, v] of [["CFBundleIdentifier", id], ["CFBundleExecutable", "Vazia"], ["CFBundleName", "Vazia"], ["CFBundlePackageType", "APPL"], ["CFBundleVersion", "1"], ["LSMinimumSystemVersion", "13.3"]])
      exec("plutil", ["-insert", k as string, "-string", v as string, plist]);
    exec("bash", ["-c", 'IDENTIDADE_DE_ASSINATURA=- bash apps/mac/scripts/assinar.sh "$0" "$1" apps/mac/local/janela.plist', controle, id]);
    const vazia = join(controle, "Contents/MacOS/Vazia");
    const passo = (modo: string) =>
      log.push(exec("python3", ["apps/mac/local/Provas/window.py", app, modo]));
    const serie = async (modo: string, titulo: string) => {
      // Aquecimento fora da conta.
      for (let i = 0; i < 2; i++) {
        await medir(vazia, "vazia");
        await medir(app, modo);
      }
      const a: number[] = [];
      const v: number[] = [];
      const dif: number[] = [];
      const nasce: number[] = [];
      for (let i = 0; i < 15; i++) {
        const ordem = i % 2 ? ["app", "vazia"] : ["vazia", "app"];
        const par: Record<string, number> = {};
        for (const quem of ordem) {
          const m = await medir(quem === "app" ? app : vazia, quem === "app" ? modo : "vazia");
          par[quem] = m.pronto;
          if (quem === "app") nasce.push(m.inicio);
        }
        a.push(par.app as number);
        v.push(par.vazia as number);
        dif.push((par.app as number) - (par.vazia as number));
        log.push(`${titulo} ${i + 1}: app ${Math.round(par.app as number)} · vazia ${Math.round(par.vazia as number)}`);
      }
      log.push(`RESUMO ${titulo} app: ${resumo(a)}`);
      log.push(`RESUMO ${titulo} vazia: ${resumo(v)}`);
      log.push(`RESUMO ${titulo} diferença: ${resumo(dif)}`);
      log.push(`RESUMO ${titulo} até o app nascer: ${resumo(nasce)}`);
    };
    passo("first");
    await serie("single", "1 tarefa");
    passo("seed");
    await serie("many", "10 mil");
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(log.join("\n")),
    });
  }
});
