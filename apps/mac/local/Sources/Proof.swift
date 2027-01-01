#if PROVA_LOCAL
import AppKit
import Foundation
import ShellKit
import WebKit

func proofMark(_ name: String) {
    FileHandle.standardOutput.write(Data((name + "\n").utf8))
}

/// A página avisa o que pediu e o que já mostrou como salvo. Existe só na montagem de prova.
private final class ProofMarks: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let text = message.body as? String { proofMark(text) }
    }
}

extension LocalApp {
    func prove(_ webView: WKWebView) {
        guard Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              let url = Bundle.main.url(forResource: "check", withExtension: "js"),
              CommandLine.arguments.count == 3 else { exit(64) }
        let mode = CommandLine.arguments[1]
        webView.configuration.userContentController.add(ProofMarks(), name: "prova")
        Task { @MainActor in
            do {
                // A montagem de teste conduz a janela depois de load, sem depender de
                // um método opcional de delegado definido em outra unidade Swift.
                for _ in 0..<600 {
                    if !webView.isLoading && webView.url?.absoluteString == Identidade.inicio { break }
                    try await Task.sleep(for: .milliseconds(25))
                }
                guard !webView.isLoading, webView.url?.absoluteString == Identidade.inicio else {
                    print("página indisponível, carregando=\(webView.isLoading), progresso=\(webView.estimatedProgress), bloqueio=\(blockedNavigation)")
                    exit(68)
                }
                proofMark("página pronta")
                let body = try String(contentsOf: url, encoding: .utf8)
                let result = try await webView.callAsyncJavaScript(
                    body + "\ntry { return await _check(mode, port); } catch (e) { return String(e); }", arguments: ["mode": mode, "port": CommandLine.arguments[2]],
                    in: nil, contentWorld: .page)
                guard let mark = result as? String, mark == mode else {
                    print("Prova \(mode): \(result as? String ?? "sem retorno")")
                    exit(65)
                }
                if ["single", "many", "control"].contains(mode) {
                    let marks = try await webView.callAsyncJavaScript(
                        "return JSON.stringify(performance.getEntriesByType('mark').filter(m => m.name.startsWith('t-')).map(m => [m.name.slice(2), m.startTime]))",
                        arguments: [:], in: nil, contentWorld: .page)
                    if let text = marks as? String { proofMark("marks " + text) }
                    proofMark("active \(NSApp.isActive) visible \(webView.window?.occlusionState.contains(.visible) == true)")
                }
                if mode == "network" {
                    for _ in 0..<100 where !blockedNavigation {
                        try await Task.sleep(for: .milliseconds(20))
                    }
                    guard blockedNavigation, webView.url?.absoluteString == Identidade.inicio else { exit(66) }
                }
                print("OK \(mode)")
                exit(0)
            } catch {
                let why = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                print("Prova \(mode): \(why ?? "falha no WebKit")")
                exit(67)
            }
        }
    }
}
#endif
