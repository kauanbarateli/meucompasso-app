#if PROVA_LOCAL
import AppKit
import WebKit

extension LocalApp {
    /// Dentro da pausa real, antes de trocar os diretórios da restauração.
    func proveRestoreBlock() -> Bool {
        guard let panel, shortcut?.press() == true, panel.isVisible, panel.explainsRestore else { return false }
        panel.editor.string = "Rascunho da troca"
        panel.simulate(36)
        let kept = panel.isVisible && panel.editor.string == "Rascunho da troca" && panel.explainsRestore
        panel.editor.string = ""
        panel.simulate(53)
        return kept && !panel.isVisible
    }

    func proveShortcut(_ mode: String, _ view: WKWebView) async throws {
        guard let panel, let shortcut else { exit(85) }
        let ready = try await view.callAsyncJavaScript(#"""
            for (let n = 0; n < 400; n++) {
              if (window.saveQuickCapture && document.querySelector('a[href="#ajustes"]')) return true;
              await new Promise(resolve => setTimeout(resolve, 25));
            }
            return false;
            """#, arguments: [:], in: nil, contentWorld: .page)
        guard ready as? Bool == true else { proofMark("Captura indisponível"); exit(85) }
        if mode == "captureCreate" {
            guard shortcut.selected == "c", shortcut.unavailable == nil else { exit(86) }
            _ = try await view.callAsyncJavaScript("""
                const address = new URL(location.href);
                address.searchParams.set("semana", "2026-03-16");
                history.replaceState(history.state, "", address);
                return true;
                """, arguments: [:], in: nil, contentWorld: .page)
            for _ in 0..<40 where view.url?.query == nil { try await Task.sleep(for: .milliseconds(25)) }
            guard view.url?.query == "semana=2026-03-16", view.isLocalPage else { exit(86) }
            proofMark("OK página local com semana selecionada")
            NSApp.deactivate()
            try await Task.sleep(for: .milliseconds(400))
            let previous = NSWorkspace.shared.frontmostApplication?.processIdentifier
            guard !NSApp.isActive, shortcut.press(), panel.isVisible else {
                proofMark("Atalho em segundo plano indisponível")
                exit(87)
            }
            panel.editor.insertText("Cartas de navegação", replacementRange: NSRange(location: 0, length: 0))
            try await panel.sample("claro", .aqua)
            panel.simulate(53)
            try await Task.sleep(for: .milliseconds(300))
            guard !panel.isVisible, previous != nil,
                  previous == NSWorkspace.shared.frontmostApplication?.processIdentifier,
                  shortcut.press(), panel.editor.string == "Cartas de navegação" else {
                proofMark("Falha no retorno do foco ou do rascunho")
                exit(88)
            }
            try await panel.sample("grafite", .darkAqua)
            panel.simulate(36)
            panel.simulate(36)
            for _ in 0..<400 where panel.isVisible { try await Task.sleep(for: .milliseconds(25)) }
            guard !panel.isVisible && !panel.pending else { proofMark("Falha ao guardar"); exit(89) }
            proofMark("OK segundo plano, Esc, foco, rascunho e Enter")
        } else {
            let checked = try await view.callAsyncJavaScript(#"""
              let step = 1;
              try {
                const wait = async fn => {
                  for (let n = 0; n < 260; n++) {
                    if (fn()) return;
                    await new Promise(resolve => setTimeout(resolve, 35));
                  }
                  throw Error();
                };
                document.querySelector('a[href="#ajustes"]').click();
                const menu = () => document.querySelector('#capture-shortcut');
                await wait(() => menu() && !menu().disabled);
                const choose = async key => {
                  menu().value = key;
                  menu().dispatchEvent(new Event('change', {bubbles:true}));
                  await new Promise(resolve => setTimeout(resolve, 90));
                  await wait(() => !menu().disabled && menu().value === key &&
                    !document.querySelector(".ajustes-locais").innerText.includes("está ocupado"));
                };
                if (mode === "captureRead") {
                  step = 2;
                  await wait(() => document.querySelector(".ajustes-locais").innerText.includes("⌃⌥C está ocupado"));
                  if (menu().value !== "c") return step;
                  window.webkit.messageHandlers.prova.postMessage("foto ocupado");
                  await new Promise(resolve => setTimeout(resolve, 1700));
                  step = 3;
                  await choose("space");
                  step = 4;
                  await choose("n");
                } else {
                  step = 5;
                  if (menu().value !== "n") return step;
                  await choose("off");
                }
                step = 6;
                document.querySelector('a[href="#painel"]').click();
                const button = () => [...document.querySelectorAll('#painel button')].find(b => b.textContent.trim()==="Capturar");
                await wait(button);
                button().click();
                step = 7;
                const dialog = () => document.querySelector("dialog[open]")?.innerText || "";
                await wait(() => dialog().includes("Cartas de navegação"));
                if (dialog().split("Cartas de navegação").length !== 2) return step;
                return 0;
              } catch { return step; }
              """#, arguments: ["mode": mode], in: nil, contentWorld: .page)
            guard checked as? Int == 0 else { proofMark("Falha nos ajustes: \(checked as? Int ?? -1)"); exit(90) }
            if mode == "captureRead" {
                guard shortcut.selected == "n", shortcut.press(), panel.isVisible else { exit(91) }
                panel.simulate(53)
                proofMark("OK conflito, espaço, N e uma só captura no disco")
            } else {
                guard shortcut.selected == "off", !shortcut.press(), !panel.isVisible else { exit(92) }
                proofMark("OK escolha persistida e atalho desligado")
            }
        }
        UserDefaults.standard.synchronize()
        proofMark("OK \(mode)")
        exit(0)
    }
}

private extension CapturePanel {
    func simulate(_ key: UInt16) {
        let text = key == 36 ? "\r" : "\u{1b}"
        guard let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
            windowNumber: windowNumber, context: nil, characters: text, charactersIgnoringModifiers: text,
            isARepeat: false, keyCode: key) else { exit(93) }
        sendEvent(event)
    }

    func sample(_ name: String, _ theme: NSAppearance.Name) async throws {
        appearance = NSAppearance(named: theme)
        try await Task.sleep(for: .milliseconds(400))
        proofMark("painel \(name) \(windowNumber)")
        try await Task.sleep(for: .milliseconds(1400))
    }
}
#endif
