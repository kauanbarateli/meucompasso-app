import AppKit
import DadosLocais
import ShellKit
import WebKit

@MainActor
final class LocalApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow?
    private var disk: LocalDisk?
    private weak var page: WKWebView?
    #if PROVA_LOCAL
    var blockedNavigation = false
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
        disk = LocalDisk(directory: base.appendingPathComponent(id + ".dados", isDirectory: true))
        let name = bundle.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "App"
        let menu = NSMenu()
        let application = NSMenu()
        application.addItem(withTitle: "Encerrar \(name)", action: #selector(NSApplication.terminate(_:)),
                            keyEquivalent: "q")
        menu.addItem(NSMenuItem())
        menu.items[0].submenu = application
        NSApp.mainMenu = menu

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let files = LocalFiles(resources.appendingPathComponent("pagina"))
        config.setURLSchemeHandler(files, forURLScheme: Identidade.esquemaDoPacote)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ponte")
        let view = WKWebView(frame: .zero, configuration: config)
        page = view
        view.navigationDelegate = self
        view.configuration.userContentController.add(WindowTheme(view), name: "temaDaJanela")
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 600),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.contentMinSize = NSSize(width: 320, height: 300)
        window.title = name
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.center()
        self.window = window
        view.load(URLRequest(url: start))
        #if PROVA_LOCAL
        window.orderFront(nil)
        proofMark("janela aberta")
        prove(view)
        #else
        window.makeKeyAndOrderFront(nil)
        #endif
    }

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
        guard trusted(message, page), let disk else { return (nil, "origem_recusada") }
        guard case .success(.copia(.motor(let request))) = Ponte.ler(message.body)
        else { return (Ponte.resposta(.falha(codigo: "pedido_recusado", mensagem: "Pedido indisponível.")), nil) }
        #if PROVA_LOCAL
        proofMark("ponte")
        #endif
        let nativeStart = DispatchTime.now().uptimeNanoseconds
        let result = await disk.process(request)
        #if PROVA_LOCAL
        proofMark("disco respondeu")
        #endif
        let ioEnd = DispatchTime.now().uptimeNanoseconds
        let reply = Ponte.resposta(result)
        let nativeEnd = DispatchTime.now().uptimeNanoseconds
        var bytes = 0
        if case .dados(let data) = result { bytes = data.count }
        proofMark("native \(nativeStart) \(ioEnd) \(nativeEnd) \(bytes)")
        return (reply, nil)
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
    init(_ resources: URL) { files = Pacote(raiz: resources) }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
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
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

let app = NSApplication.shared
let delegate = LocalApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
withExtendedLifetime(delegate) { app.run() }
