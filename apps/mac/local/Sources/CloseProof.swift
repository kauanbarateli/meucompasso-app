#if PROVA_LOCAL
import AppKit
import WebKit

/// Exercita os pedidos reais de saída. Só a resposta de Notas é simulada.
@MainActor
final class CloseProof: NSObject {
    private let mode: String
    private let window: NSWindow
    private let app: LocalApp
    private var attempt = 0

    private init(_ mode: String, window: NSWindow, app: LocalApp) {
        self.mode = mode
        self.window = window
        self.app = app
        super.init()
    }

    static func run(_ mode: String, webView: WKWebView, app: LocalApp) async throws {
        guard let window = webView.window else { exit(71) }
        _ = try await webView.callAsyncJavaScript(
            """
            // A tela instala a proteção ao montar. Antes disso, trocaria a resposta simulada pela dela.
            for (let n = 0; n < 400 && !window.salvarAntesDeFechar; n++)
                await new Promise(resolve => setTimeout(resolve, 25));
            if (!window.salvarAntesDeFechar) throw Error("a tela não instalou a proteção de saída");
            let attempts = 0;
            if (absent) {
                delete window.salvarAntesDeFechar;
            } else {
                window.salvarAntesDeFechar = async () => {
                    const n = ++attempts;
                    const mark = s => window.webkit.messageHandlers.prova.postMessage(s);
                    mark("início " + n);
                    await new Promise(resolve => setTimeout(resolve, 150));
                    // A ponte que grava as notas continua atendendo durante a saída.
                    const reply = await window.webkit.messageHandlers.ponte.postMessage({
                        contract: "ponte-mac/v1", type: "notas", action: "situacao"
                    });
                    if (!reply.ok) throw Error("ponte indisponível");
                    if (n === 1) { mark("recusou"); return false; }
                    if (n === 2) { mark("erro"); throw Error("gravação simulada"); }
                    mark("confirmou");
                    return true;
                };
            }
            return true;
            """, arguments: ["absent": mode == "saveAbsent"], in: nil, contentWorld: .page)
        CloseProof(mode, window: window, app: app).start()
    }

    private func start() {
        NotificationCenter.default.addObserver(self, selector: #selector(exiting(_:)),
                                               name: NSApplication.willTerminateNotification, object: nil)
        // Inicia a ação pelo laço normal da janela, fora de uma tarefa do ator principal.
        _ = Timer.scheduledTimer(timeInterval: 0.1, target: self, selector: #selector(request(_:)),
                                 userInfo: nil, repeats: true)
    }

    @objc private func request(_ timer: Timer) {
        guard app.saveAttempt == nil else { return }
        guard window.isVisible else { proofMark("janela fechada cedo"); exit(72) }
        attempt += 1
        guard attempt <= (mode == "saveAbsent" ? 1 : 3) else { proofMark("saída recusada"); exit(73) }
        proofMark("aberta \(attempt)")
        if mode == "saveButton" {
            window.performClose(nil)
        } else {
            guard let menu = NSApp.mainMenu?.items.first?.submenu,
                  let index = menu.items.firstIndex(where: {
                      $0.keyEquivalent == "q" && $0.keyEquivalentModifierMask.contains(.command)
                          && $0.action == #selector(NSApplication.terminate(_:))
                  }) else { proofMark("atalho ausente"); exit(74) }
            menu.performActionForItem(at: index)
        }
    }

    @objc private func exiting(_ notification: Notification) {
        proofMark("OK \(mode)")
    }
}
#endif
