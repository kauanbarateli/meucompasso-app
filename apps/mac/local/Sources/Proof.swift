#if PROVA_LOCAL
import AppKit
import LocalBackup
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
              CommandLine.arguments.count == 3 else { exit(64) }
        let mode = CommandLine.arguments[1]
        let area = mode.hasPrefix("area")
        let photos = mode.hasPrefix("photo")
        let script = photos ? "photos" : (area ? "note-area" : "check")
        let call = photos ? "PhotoProof.run(mode)" : (area ? "NoteProof.run(mode)" : "_check(mode, port)")
        guard let url = Bundle.main.url(forResource: script, withExtension: "js") else { exit(64) }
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
                // Os percursos de outras áreas partem de uma instalação já configurada.
                // Na primeira janela vazia, pule pelo mesmo botão que a pessoa usaria.
                if ["cuStart", "first", "areaStart", "areaRebuild", "photoCreate", "confere", "single", "many", "captureCreate", "noticeCreate", "noticeDenied"].contains(mode)
                    || mode.hasPrefix("comandos-") || mode.hasPrefix("photo-") {
                    _ = try await webView.callAsyncJavaScript(#"""
                    for (let n = 0; n < 400; n++) {
                      if (document.querySelector(".tarefas-locais, .falha-local")) return true;
                      const skip = document.querySelector('.first-run[data-step="start"] footer button:enabled');
                      if (skip) { skip.click(); return true; }
                      await new Promise(resolve => setTimeout(resolve, 25));
                    }
                    throw Error("A janela inicial não abriu");
                    """#, arguments: [:], in: nil, contentWorld: .page)
                }
                proofMark("página pronta")
                if mode.hasPrefix("cu") {
                    guard let script = Bundle.main.url(forResource: "clickup", withExtension: "js"),
                          let number = webView.window?.windowNumber else { exit(85) }
                    proofMark("janela \(number)")
                    let body = try String(contentsOf: script, encoding: .utf8)
                    let result = try await webView.callAsyncJavaScript(
                        body + "\nreturn await _verifyClickUp(mode, pendingID)", arguments: ["mode": mode, "pendingID": CommandLine.arguments[2]],
                        in: nil, contentWorld: .page)
                    guard result as? Bool == true else { exit(86) }
                    proofMark("OK \(mode)")
                    exit(0)
                }
                if notifications.trial.enabled {
                    if mode == "noticeProbe" {
                        await notifications.trial.probe()
                    } else {
                        try await notifications.trial.exercise(mode, in: webView)
                    }
                    proofMark("OK \(mode)")
                    exit(0)
                }
                if mode.hasPrefix("capture") {
                    try await proveShortcut(mode, webView)
                    return
                }
                if mode.hasPrefix("backupUILibrary"), !["backupUILibraryRestore", "backupUILibraryCopy"].contains(mode) {
                    try await LibraryWindowProof.run(mode, in: webView)
                    return
                }
                if mode.hasPrefix("backupUI") {
                    do { try await BackupWindowProof.run(mode, in: webView) }
                    catch { exit(83) }
                    return
                }
                if mode == "saveButton" || mode == "saveQuit" || mode == "saveAbsent" {
                    try await CloseProof.run(mode, webView: webView, app: self)
                    return
                }
                let body = try String(contentsOf: url, encoding: .utf8)
                let result = try await webView.callAsyncJavaScript(
                    body + "\ntry { return await \(call); } catch (e) { return String(e); }", arguments: ["mode": mode, "port": CommandLine.arguments[2], "synthetic": try WindowTrial.synthetic()],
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
