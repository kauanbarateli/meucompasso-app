// Abre a página de prova em um WKWebView, servida por um esquema próprio, como o
// app de Mac fará com o pacote local. Confere os vetores ou mede o desbloqueio.
// uso: webview <pasta PR-08> <pasta do hash-wasm> <conferir|medir>
import Cocoa
import WebKit

let argumentos = CommandLine.arguments
let raiz = URL(fileURLWithPath: argumentos[1]).standardizedFileURL
let hashWasm = URL(fileURLWithPath: argumentos[2]).standardizedFileURL
let modo = argumentos[3]
let csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"

final class Arquivos: NSObject, WKURLSchemeHandler {
  func webView(_ webView: WKWebView, start tarefa: WKURLSchemeTask) {
    let url = tarefa.request.url!
    let daBiblioteca = url.path.hasPrefix("/hash-wasm/")
    let base = daBiblioteca ? hashWasm : raiz
    let relativo = daBiblioteca ? String(url.path.dropFirst("/hash-wasm/".count)) : String(url.path.dropFirst())
    let arquivo = base.appendingPathComponent(relativo).standardizedFileURL
    let tipos = ["html": "text/html; charset=utf-8", "mjs": "text/javascript", "js": "text/javascript", "json": "application/json"]
    let dados = arquivo.path.hasPrefix(base.path + "/") ? try? Data(contentsOf: arquivo) : nil
    let resposta = HTTPURLResponse(url: url, statusCode: dados == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: [
      "Content-Type": tipos[arquivo.pathExtension] ?? "application/octet-stream",
      "Content-Security-Policy": csp,
    ])!
    tarefa.didReceive(resposta)
    tarefa.didReceive(dados ?? Data())
    tarefa.didFinish()
  }
  func webView(_ webView: WKWebView, stop tarefa: WKURLSchemeTask) {}
}

let chamada = modo == "medir"
  ? "await window.prova.medir({ custo: { memory_kib: 131072, iterations: 3, parallelism: 1 } })"
  : "await window.prova.conferir()"

_ = NSApplication.shared
let configuracao = WKWebViewConfiguration()
configuracao.websiteDataStore = .nonPersistent()
configuracao.setURLSchemeHandler(Arquivos(), forURLScheme: "prova")
let vista = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 300), configuration: configuracao)
vista.load(URLRequest(url: URL(string: "prova://cofre/verificador/navegador/pagina.html")!))

Task { @MainActor in
  do {
    var pronta = false
    for _ in 0..<300 where !pronta {
      pronta = (try? await vista.evaluateJavaScript("Boolean(window.prova)") as? Bool) == true
      if !pronta { try await Task.sleep(nanoseconds: 100_000_000) }
    }
    guard pronta else { print("a página não carregou"); exit(1) }
    let saida = try await vista.callAsyncJavaScript(
      "const r = \(chamada); return JSON.stringify({ ambiente: window.prova.ambiente(), r })",
      arguments: [:], in: nil, contentWorld: .page)
    // Imprimir não basta: o código de saída diz se a prova passou.
    guard let texto = saida as? String,
          let objeto = try JSONSerialization.jsonObject(with: Data(texto.utf8)) as? [String: Any],
          let r = objeto["r"] as? [String: Any] else { print("FALHOU sem resultado"); exit(1) }
    print(texto)
    if modo == "medir" { exit(r["total_ms"] == nil ? 1 : 0) }
    guard var falhou = r["falhou"] as? [String], let passou = r["passou"] as? Int else { print("FALHOU resultado incompleto"); exit(1) }
    if passou == 0 { falhou.append("nenhuma conferência executada") }
    for nome in falhou { print("FALHOU \(nome)") }
    exit(falhou.isEmpty ? 0 : 1)
  } catch {
    print("erro: \((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error.localizedDescription)")
    exit(1)
  }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 300) { print("tempo esgotado"); exit(1) }
NSApplication.shared.run()
