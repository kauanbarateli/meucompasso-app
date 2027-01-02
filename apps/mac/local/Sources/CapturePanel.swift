import AppKit
import ShellKit
import WebKit

/// O painel recebe o teclado sem ativar a janela principal ou mudar de mesa.
/// Ao sair, o sistema devolve a digitação à janela que estava em uso.
@MainActor
final class CapturePanel: NSPanel, NSTextViewDelegate {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    private let page: WKWebView
    private let blocked: () -> Bool
    let editor = NSTextView(frame: NSRect(x: 0, y: 0, width: 436, height: 80))
    private let button = NSButton(title: "Guardar", target: nil, action: nil)
    private let hint = NSTextField(wrappingLabelWithString: "")
    private let placeholder = NSTextField(labelWithString: "O que você quer guardar?")
    private var attempt: UUID?
    private var draft = UUID()
    var pending: Bool { attempt != nil || !editor.string.isEmpty }
    private let restoring = "Restauração em andamento. Reabra o app antes de guardar."
    var explainsRestore: Bool { !button.isEnabled && hint.stringValue == restoring }

    init(page: WKWebView, blocked: @escaping () -> Bool) {
        self.page = page
        self.blocked = blocked
        super.init(contentRect: NSRect(x: 0, y: 0, width: 480, height: 196),
                   styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
                   backing: .buffered, defer: false)
        isRestorable = false
        isReleasedWhenClosed = false
        title = "Captura rápida"
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        isMovableByWindowBackground = true
        collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary, .transient]
        level = .floating
        hidesOnDeactivate = false
        let heading = NSTextField(labelWithString: title)
        heading.frame = NSRect(x: 20, y: 152, width: 380, height: 26)
        heading.font = .systemFont(ofSize: 19, weight: .bold)
        let close = NSButton(image: NSImage(systemSymbolName: "xmark", accessibilityDescription: "Fechar")!,
                             target: self, action: #selector(dismissPanel))
        close.frame = NSRect(x: 426, y: 150, width: 36, height: 32)
        close.isBordered = false
        close.toolTip = "Fechar (Esc)"
        let scroll = NSScrollView(frame: NSRect(x: 22, y: 62, width: 436, height: 80))
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.wantsLayer = true
        scroll.layer?.cornerRadius = 9
        scroll.layer?.masksToBounds = true
        editor.autoresizingMask = [.width]
        editor.textContainer?.widthTracksTextView = true
        editor.textContainerInset = NSSize(width: 7, height: 11)
        editor.isRichText = false
        editor.isAutomaticQuoteSubstitutionEnabled = false
        editor.isAutomaticDashSubstitutionEnabled = false
        editor.allowsUndo = true
        editor.font = .systemFont(ofSize: 15)
        editor.setAccessibilityLabel("O que você quer guardar?")
        editor.delegate = self
        scroll.documentView = editor
        placeholder.frame = NSRect(x: 32, y: 107, width: 370, height: 24)
        placeholder.font = editor.font
        placeholder.textColor = .secondaryLabelColor
        placeholder.isEnabled = false
        placeholder.setAccessibilityElement(false)
        hint.frame = NSRect(x: 20, y: 9, width: 322, height: 40)
        hint.font = .systemFont(ofSize: 12)
        button.frame = NSRect(x: 352, y: 12, width: 115, height: 38)
        button.bezelStyle = .rounded
        button.bezelColor = NSColor(srgbRed: 0.19, green: 0.28, blue: 0.80, alpha: 1)
        button.controlSize = .large
        button.target = self
        button.action = #selector(submit)
        for item in [heading, close, scroll, placeholder, hint, button] as [NSView] {
            contentView?.addSubview(item)
        }
    }

    func present() {
        appearance = page.window?.appearance
        if !isVisible { center() }
        refresh()
        makeKeyAndOrderFront(nil)
        orderFrontRegardless()
        makeFirstResponder(editor)
    }

    func refresh(_ error: String? = nil) {
        let paused = blocked()
        let message = paused ? restoring : error
        editor.isEditable = !paused && attempt == nil
        button.isEnabled = editor.isEditable
        placeholder.isHidden = !editor.string.isEmpty || paused
        hint.stringValue = message ?? (attempt != nil ? "Guardando…" : "Enter para guardar · ⇧ Enter para nova linha")
        hint.textColor = message == nil ? .secondaryLabelColor : .labelColor
    }

    func textDidChange(_ notification: Notification) {
        draft = UUID()
        refresh()
    }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown && !editor.hasMarkedText() {
            if event.keyCode == 53 { dismissPanel(); return }
            if (event.keyCode == 36 || event.keyCode == 76) && !event.modifierFlags.contains(.shift) {
                if !event.isARepeat { submit() }
                return
            }
        }
        super.sendEvent(event)
    }

    @objc private func dismissPanel() {
        if attempt == nil { orderOut(nil) }
    }

    @objc private func submit() {
        guard attempt == nil else { return }
        guard !blocked(), page.url?.absoluteString == Identidade.inicio else {
            refresh("Aguarde a abertura do app e tente de novo.")
            return
        }
        let text = editor.string
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.unicodeScalars.count <= 10_000, !text.utf8.contains(0) else {
            refresh("Escreva de 1 a 10 mil caracteres.")
            return
        }
        let token = UUID()
        attempt = token
        refresh()
        let timeout = Timer(timeInterval: 30, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.finish(token, saved: false) }
        }
        RunLoop.main.add(timeout, forMode: .common)
        page.callAsyncJavaScript("return await window.saveQuickCapture(id, text)",
            arguments: ["id": draft.uuidString, "text": text], in: nil, in: .page
        ) { [weak self] result in
            timeout.invalidate()
            guard case .success(let value) = result, let flag = value as? NSNumber,
                  CFGetTypeID(flag) == CFBooleanGetTypeID(), flag.boolValue else {
                self?.finish(token, saved: false)
                return
            }
            self?.finish(token, saved: true)
        }
    }

    private func finish(_ token: UUID, saved: Bool) {
        guard token == attempt else { return }
        attempt = nil
        if saved {
            editor.string = ""
            editor.undoManager?.removeAllActions()
            draft = UUID()
            orderOut(nil)
            refresh()
        } else {
            refresh("Não consegui confirmar a gravação. Tente de novo.")
            makeFirstResponder(editor)
        }
    }

    func canQuit() -> Bool {
        guard attempt == nil else { return false }
        guard pending else { return true }
        let alert = NSAlert()
        alert.messageText = "Descartar o texto da captura?"
        alert.informativeText = "O rascunho fica disponível só enquanto o app estiver aberto."
        alert.addButton(withTitle: "Continuar editando")
        alert.addButton(withTitle: "Descartar e encerrar")
        if alert.runModal() == .alertSecondButtonReturn { return true }
        present()
        return false
    }
}
