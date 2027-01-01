#if PROVA_LOCAL
import AppKit
import Foundation
import ShellKit
import WebKit

extension LocalApp {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              let url = Bundle.main.url(forResource: "check", withExtension: "js"),
              CommandLine.arguments.count == 3 else { exit(64) }
        let mode = CommandLine.arguments[1]
        Task { @MainActor in
            do {
                let body = try String(contentsOf: url, encoding: .utf8)
                let result = try await webView.callAsyncJavaScript(
                    body + "\ntry { return await _check(mode, port); } catch (e) { return String(e); }", arguments: ["mode": mode, "port": CommandLine.arguments[2]],
                    in: nil, contentWorld: .page)
                guard let mark = result as? String, mark == mode else {
                    print("Prova \(mode): \(result as? String ?? "sem retorno")")
                    exit(65)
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
