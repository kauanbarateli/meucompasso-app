import AppKit
import DadosLocais
import LocalBackup
import LocalImports
import NoteFiles
import ShellKit
import WebKit

@MainActor
final class LocalApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow?
    private var disk: LocalDisk?
    let notifications = LocalNotifications()

    func applicationWillFinishLaunching(_ notification: Notification) { notifications.start() }
    func applicationDidBecomeActive(_ notification: Notification) { notifications.activated() }

    private let photos = PhotoBridge()
    private var clickUp: ClickUpBridge?
    private let covers = CoverCatalog()
    private var notes: NoteBridge?
    private var backups: BackupBridge?
    private(set) var shortcut: CaptureShortcut?
    private(set) var panel: CapturePanel?
    private weak var page: WKWebView?
    private(set) var saveAttempt: UUID?
    #if PROVA_LOCAL
    var blockedNavigation = false
    func application(_ sender: NSApplication, open urls: [URL]) {
        guard Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              CommandLine.arguments.dropFirst().first == "notes1",
              urls.count == 1, let url = urls.first, url.lastPathComponent == "Notas" else { return }
        NoteBridge.receiveTestFolder(url)
    }
    #endif

    func applicationDidFinishLaunching(_ notification: Notification) {
        #if PROVA_LOCAL
        proofMark("início")
        #endif
        let bundle = Bundle.main
        guard let id = bundle.bundleIdentifier, id != Identidade.identificador,
              let resources = bundle.resourceURL, let start = URL(string: Identidade.inicio),
              let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { return NSApp.terminate(nil) }
        var directory = base.appendingPathComponent(id + ".dados", isDirectory: true)
        #if PROVA_LOCAL
        if CommandLine.arguments[1].hasPrefix("photoStart-") {
            let scenario = String(CommandLine.arguments[1].split(separator: "-")[1])
            directory = base.appendingPathComponent(id + "." + scenario + ".dados", isDirectory: true)
        }
        do { try WindowTrial.prepare(directory) }
        catch { proofMark("Falha nos dados da janela de cópia"); exit(79) }
        // A mesma permissão de pasta, agora com um banco que nunca viu as notas.
        if CommandLine.arguments.dropFirst().first == "areaRebuild" {
            directory = base.appendingPathComponent(UUID().uuidString, isDirectory: true)
        }
        #endif
        let disk = LocalDisk(directory: directory)
        self.disk = disk
        clickUp = ClickUpBridge(service: id + ".clickup")
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "clickUp")
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let files = LocalFiles(resources.appendingPathComponent("pagina"), disk: disk, covers: covers)
        config.userContentController.addUserScript(WKUserScript(
            source: "window.__capaRealNoMac = true", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.setURLSchemeHandler(files, forURLScheme: Identidade.esquemaDoPacote)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ponte")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "paginas")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "captureShortcut")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "localNotifications")
        let frame = NSRect(x: 0, y: 0, width: 900, height: 600)
        let view = WKWebView(frame: frame, configuration: config)
        page = view
        notifications.attach(view)
        view.navigationDelegate = self
        panel = CapturePanel(page: view) { [weak self] in
            guard let self else { return true }
            return self.backups?.switching == true || self.backups?.mustReopen == true
        }
        shortcut = CaptureShortcut { [weak self] in
            guard let self, self.saveAttempt == nil else { return }
            self.panel?.present()
        }
        view.configuration.userContentController.add(WindowTheme(view), name: "temaDaJanela")
        // O processo do WebKit pode iniciar enquanto o AppKit monta o menu e a janela.
        view.load(URLRequest(url: start))

        let name = bundle.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "App"
        let notesBase = BackupBridge.notesBase(directory: directory, legacy: base)
        notes = NoteBridge(base: notesBase, name: name) { [weak view] in
            guard let view, view.isLocalPage else { return }
            view.evaluateJavaScript("window.dispatchEvent(new Event('casca:notasAlteradas'))",
                                    completionHandler: nil)
        }
        if let notes {
            backups = BackupBridge(directory: directory, notes: notes, save: { [weak self] in
                guard let self, self.saveAttempt == nil, let page = self.page,
                      page.isLocalPage else { return false }
                guard self.panel?.pending != true else {
                    self.panel?.present()
                    self.panel?.refresh("Guarde ou apague o rascunho antes de restaurar.")
                    return false
                }
                let ready: Bool = await withCheckedContinuation { continuation in
                    page.callAsyncJavaScript(
                        "return await (window.salvarAntesDeFechar?.() ?? true)",
                        arguments: [:], in: nil, in: .page
                    ) { result in
                        guard case .success(let value) = result, let flag = value as? NSNumber,
                              CFGetTypeID(flag) == CFBooleanGetTypeID()
                        else { return continuation.resume(returning: false) }
                        continuation.resume(returning: flag.boolValue)
                    }
                }
                return ready && self.panel?.pending != true
            }, pause: { [photos, weak self] value in
                await self?.clickUp?.pause(value)
                if value { self?.panel?.refresh() }
                // Primeiro invalide a seleção em memória. O ator termina a transação
                // de foto em curso e fecha o banco antes de autorizar a troca.
                if value { photos.setPaused(true) }
                await disk.setPaused(value)
                await self?.notifications.pause(value)
                #if PROVA_LOCAL
                if value && WindowTrial.enabled {
                    guard let self, self.proveRestoreBlock() else { exit(84) }
                    guard let clickUp = self.clickUp else { exit(85) }
                    let trial = try? ClickUpCall(["action": "conectar", "chave": "invalid"])
                    guard let trial else { exit(85) }
                    do { _ = try await clickUp.handle(trial); exit(85) }
                    catch { proofMark("ClickUp parado antes da troca") }
                    // Se uma solicitação tivesse passado pela janela antes da
                    // pausa, nem aplicar nem remover poderia chegar ao banco.
                    do {
                        let sample = try BackupBenchmark.samplePhoto()
                        for change: LocalPhoto? in [sample, nil] {
                            do {
                                try await disk.replacePhoto(.panel, previous: nil, with: change)
                                exit(80)
                            } catch LocalDatabase.Issue.unreadable {}
                        }
                    } catch { exit(81) }
                }
                #endif
                if !value { photos.setPaused(false) }
            })
            backups?.start()
        }
        let menu = NSMenu()
        let application = NSMenu()
        application.addItem(withTitle: "Encerrar \(name)", action: #selector(NSApplication.terminate(_:)),
                            keyEquivalent: "q")
        menu.addItem(NSMenuItem())
        menu.items[0].submenu = application
        NSApp.mainMenu = menu

        let window = NSWindow(contentRect: frame,
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.contentMinSize = NSSize(width: 320, height: 300)
        window.title = name
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = view
        window.center()
        self.window = window
        window.makeKeyAndOrderFront(nil)
        #if PROVA_LOCAL
        proofMark("janela aberta")
        proofMark("janela \(window.windowNumber)")
        prove(view)
        #endif
    }

    func applicationWillTerminate(_ notification: Notification) {
        shortcut?.stop()
        photos.stop()
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { photos.reset() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { photos.reset() }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard webView === page, action.targetFrame?.isMainFrame == true, !action.shouldPerformDownload,
              action.request.url?.absoluteString == Identidade.inicio else {
            #if PROVA_LOCAL
            blockedNavigation = true
            #endif
            return .cancel
        }
        return .allow
    }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage) async -> (Any?, String?) {
        if backups?.switching == true || backups?.mustReopen == true { return (nil, "reabrir_app") }
        guard trusted(message, page), let disk else { return (nil, "origem_recusada") }
        if message.name == "clickUp" {
            guard let clickUp, let fields = message.body as? [String: Any] else { return (nil, "pedido_recusado") }
            do {
                let result = try await clickUp.handle(ClickUpCall(fields))
                guard backups?.switching != true && backups?.mustReopen != true else { return (nil, "reabrir_app") }
                return (result.fields, nil)
            } catch { return (nil, "pedido_recusado") }
        }
        if message.name == "localNotifications", let command = message.body as? String, let window {
            #if PROVA_LOCAL
            if let result = notifications.trial.handle(command, notifications) { return (result, nil) }
            let simulated = notifications.trial.enabled
            #else
            let simulated = false
            #endif
            if command == "enable" && !simulated && !photos.consumeGesture(in: window) {
                return (nil, "pedido_recusado")
            }
            return (await notifications.reply(command), nil)
        }
        if message.name == "captureShortcut" {
            guard let key = message.body as? String, let state = shortcut?.reply(key) else {
                return (nil, "pedido_recusado")
            }
            return (state, nil)
        }
        if message.name == "ponte", let fields = message.body as? [String: Any],
           fields["type"] as? String == "capasLocais" {
            guard fields["contract"] as? String == Ponte.contrato, fields.count == 4,
                  let window, photos.consumeGesture(in: window) else { return (nil, "pedido_recusado") }
            do {
                let result: Data
                switch fields["action"] as? String {
                case "procurar":
                    guard let input = fields["input"] as? [String: Any] else { return (nil, "pedido_recusado") }
                    let query = try BookQuery(input)
                    result = try await covers.search(query)
                case "guardar":
                    guard let raw = fields["cover_id"] as? NSNumber, CFGetTypeID(raw) != CFBooleanGetTypeID(),
                          let number = fields["cover_id"] as? Int, RotaDaCapa.numeros.contains(number),
                          let bytes = await covers.preview(number) else { return (nil, "pedido_recusado") }
                    try await disk.keepCover(number, bytes: bytes)
                    result = Data("true".utf8)
                default: return (nil, "pedido_recusado")
                }
                guard backups?.switching != true && backups?.mustReopen != true else { return (nil, "reabrir_app") }
                return (Ponte.resposta(.dados(result)), nil)
            } catch {
                return (Ponte.resposta(.falha(codigo: "indisponivel", mensagem: "Capa indisponível.")), nil)
            }
        }
        if message.name == "ponte", let fields = message.body as? [String: Any],
           fields["type"] as? String == "escolherExtrato" {
            guard fields.count == 2, fields["contract"] as? String == Ponte.contrato,
                  let window, photos.consumeGesture(in: window) else { return (nil, "pedido_recusado") }
            let result = await StatementFile.choose(in: window)
            guard backups?.switching != true && backups?.mustReopen != true else { return (nil, "reabrir_app") }
            return (Ponte.resposta(result, limiteDaResposta: 2_670_000), nil)
        }
        if message.name == "ponte", let fields = message.body as? [String: Any],
           fields["type"] as? String == "fotos" {
            let result = await photos.reply(fields, window: window, disk: disk)
            return (Ponte.resposta(result), nil)
        }
        if message.name == "ponte", let fields = message.body as? [String: Any],
           fields["type"] as? String == "copiaLocal", let backups {
            let result = await backups.reply(fields, window: window)
            if fields["action"] as? String == "restaurar", !backups.mustReopen { notifications.activated() }
            if fields["action"] as? String == "restaurar", self.panel?.pending != true {
                self.panel?.refresh()
            }
            return (Ponte.resposta(result), nil)
        }
        if message.name == "ponte", let fields = message.body as? [String: Any],
           fields["type"] as? String == "notas", let notes {
            let result = await notes.reply(fields, window: window)
            return (Ponte.resposta(result), nil)
        }
        guard case .success(.copia(.motor(let request))) = Ponte.ler(message.body)
        else { return (Ponte.resposta(.falha(codigo: "pedido_recusado", mensagem: "Pedido indisponível.")), nil) }
        // Mesmo contrato e mesma origem. Só a leitura aceita o transporte em JSON.
        if message.name == "paginas" {
            guard case .ler = request else { return (nil, "pedido_recusado") }
        }
        #if PROVA_LOCAL
        proofMark("ponte")
        #endif
        let result = await disk.process(request)
        #if PROVA_LOCAL
        proofMark("disco respondeu")
        #endif
        return (reply(for: result, serialized: message.name == "paginas"), nil)
    }

    private func reply(for result: ResultadoDoServico, serialized: Bool) -> Any {
        // A página já está em JSON autenticado. Evita montar milhares de objetos
        // Foundation e transferi-los um a um. Uma linha excepcionalmente grande
        // segue pelo caminho comum, que mede o envelope após normalizar os escapes.
        if serialized, case .dados(let bytes) = result, bytes.count < Ponte.limite,
           let json = String(data: bytes, encoding: .utf8) {
            let text = #"{"contract":"\#(Ponte.contrato)","ok":true,"data":\#(json)}"#
            if text.utf8.count <= Ponte.limite { return text }
        }
        return Ponte.resposta(result)
    }
}

// Há uma só janela. O botão pede o mesmo encerramento de ⌘Q, sem desmontar a página.
extension LocalApp: NSWindowDelegate {
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard sender === window else { return true }
        if saveAttempt == nil { NSApp.terminate(sender) }
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if backups?.mustReopen == true { return .terminateNow }
        if backups?.switching == true { return .terminateCancel }
        guard saveAttempt == nil else { return .terminateLater }
        guard panel?.canQuit() != false else { return .terminateCancel }
        guard let page, let url = page.url else { return .terminateNow }
        guard url.scheme == Identidade.esquemaDoPacote, url.host == Identidade.hostDoPacote,
              url.port == nil, url.user == nil, url.password == nil else { return .terminateCancel }

        let attempt = UUID()
        saveAttempt = attempt
        // Se a página parar de responder, cancele a saída. Uma resposta tardia
        // não pode autorizar outra tentativa, mesmo que a pessoa já tenha voltado a editar.
        let deadline = Timer(timeInterval: 30, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.finishSave(attempt, allow: false) }
        }
        RunLoop.main.add(deadline, forMode: .common)
        page.callAsyncJavaScript(
            "const saved = await (window.salvarAntesDeFechar?.() ?? true); if (saved) await window.flushNotices?.(); return saved;",
            arguments: [:], in: nil, in: .page
        ) { [weak self, weak page] result in
            deadline.invalidate()
            guard let self, let page, self.page === page,
                  case .success(let value) = result, let flag = value as? NSNumber,
                  CFGetTypeID(flag) == CFBooleanGetTypeID() else {
                self?.finishSave(attempt, allow: false)
                return
            }
            self.finishSave(attempt, allow: flag.boolValue)
        }
        return .terminateLater
    }

    private func finishSave(_ attempt: UUID, allow: Bool) {
        guard saveAttempt == attempt else { return }
        saveAttempt = nil
        NSApp.reply(toApplicationShouldTerminate: allow)
    }
}

@MainActor
extension WKWebView {
    /// A Agenda muda a semana com replaceState. O documento continua sendo a raiz do pacote.
    var isLocalPage: Bool {
        guard let url, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        parts.query = nil
        parts.fragment = nil
        return parts.string == Identidade.inicio
    }
}

@MainActor
private func trusted(_ message: WKScriptMessage, _ page: WKWebView?) -> Bool {
    let origin = message.frameInfo.securityOrigin
    return page != nil && message.webView === page && Origem.aceita(
        esquema: origin.protocol, host: origin.host, porta: origin.port,
        quadroPrincipal: message.frameInfo.isMainFrame)
}

@MainActor
private final class WindowTheme: NSObject, WKScriptMessageHandler {
    private weak var page: WKWebView?
    init(_ page: WKWebView) { self.page = page }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard trusted(message, page) else { return }
        let theme = (message.body as? [String: Any])?["theme"] as? String ?? message.body as? String
        switch theme {
        case "claro": page?.window?.appearance = NSAppearance(named: .aqua)
        case "grafite": page?.window?.appearance = NSAppearance(named: .darkAqua)
        case "sistema": page?.window?.appearance = nil
        default: break
        }
    }
}

private final class LocalFiles: NSObject, WKURLSchemeHandler {
    private let files: Pacote
    private let disk: LocalDisk
    private var pending = Set<ObjectIdentifier>()
    private let covers: CoverCatalog
    init(_ resources: URL, disk: LocalDisk, covers: CoverCatalog) {
        self.covers = covers
        files = Pacote(raiz: resources)
        self.disk = disk
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        if let url = task.request.url, task.request.httpMethod == "GET",
           RotaDaCapa.localPhoto(url) != nil || RotaDaCapa.numero(url) != nil {
            let key = ObjectIdentifier(task)
            pending.insert(key)
            Task {
                let bytes: Data?
                if let id = RotaDaCapa.localPhoto(url) {
                    bytes = try? await disk.photoBytes(id)
                } else if let number = RotaDaCapa.numero(url) {
                    if let image = try? await disk.cover(number) { bytes = image }
                    else { bytes = await covers.preview(number) }
                } else { bytes = nil }
                guard pending.remove(key) != nil else { return }
                guard let bytes, let response = HTTPURLResponse(
                    url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                        "Content-Type": tipoDaMiniatura(bytes), "Content-Length": String(bytes.count),
                    ]) else {
                    task.didFailWithError(URLError(.fileDoesNotExist))
                    return
                }
                task.didReceive(response)
                task.didReceive(bytes)
                task.didFinish()
            }
            return
        }
        guard let url = task.request.url, task.request.httpMethod == "GET",
              let file = files.recurso(url),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                             headerFields: file.cabecalhos) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(response)
        task.didReceive(file.dados)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        pending.remove(ObjectIdentifier(task))
    }
}

#if PROVA_LOCAL
if let mode = CommandLine.arguments.dropFirst().first, mode.hasPrefix("restore") {
    do { try RestoreBenchmark.run(mode) }
    catch { print("Falha no ensaio de restauração", mode); exit(69) }
    exit(0)
}
if let mode = CommandLine.arguments.dropFirst().first, ["backupSeed", "backupStop", "backupCheck"].contains(mode) {
    do { try BackupBenchmark.run(mode) }
    catch { exit(69) }
    exit(0)
}
#endif

let app = NSApplication.shared
let delegate = LocalApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
withExtendedLifetime(delegate) { app.run() }
