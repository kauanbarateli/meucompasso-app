import AppKit
import DadosLocais
import ShellKit
import WebKit

/// O app: uma janela com o pacote, os menus e de onde vêm os dados.
@MainActor
public final class Aplicativo: NSObject, NSApplicationDelegate {
    private static let chaveDeZoom = "Zoom"

    private let pacoteDoApp = Bundle.main
    private var casca: Casca?
    private var janela: NSWindow?
    #if ENSAIO
        private var ensaio: Ensaio?
    #endif

    /// O nome que a pessoa vê vem de `produto.json`, gravado no `Info.plist` na compilação.
    private var nome: String { texto("CFBundleName") ?? "App" }

    public static func rodar() {
        let app = NSApplication.shared
        let delegado = Aplicativo()
        app.delegate = delegado
        app.setActivationPolicy(.regular)
        // `NSApplication.delegate` é fraco.
        withExtendedLifetime(delegado) { app.run() }
    }

    public func applicationDidFinishLaunching(_ notificacao: Notification) {
        // Só a compilação de teste aceita apagar os dados por linha de comando: o comando de
        // remover usa, porque o macOS não deixa outro programa abrir o contêiner do app.
        if CommandLine.arguments.contains("--apagar-dados"), configuracao() != nil {
            Task { await apagarDados() }
            return
        }
        // Do mesmo modo, diz de qual pasta são os dados e desde quando ela existe.
        if CommandLine.arguments.contains("--mostrar-dados"), configuracao() != nil {
            let pasta = pastaDeDados()
            let atributos = try? FileManager.default.attributesOfItem(atPath: pasta.path)
            let criada = atributos?[.creationDate] as? Date
            print("\(pasta.path)\n\(criada?.timeIntervalSince1970 ?? 0)")
            exit(0)
        }
        NSWindow.allowsAutomaticWindowTabbing = false
        guard let recursos = pacoteDoApp.resourceURL else { return NSApp.terminate(nil) }
        _ = try? FileManager.default.createDirectory(at: pastaDeDados(), withIntermediateDirectories: true)

        var abrirExterno: (URL) -> Void = { NSWorkspace.shared.open($0) }
        #if ENSAIO
            let ensaio = Ensaio()
            self.ensaio = ensaio
            // No ensaio nada é aberto fora: o endereço é só anotado.
            abrirExterno = { ensaio.anotar($0) }
        #endif

        let casca = Casca(
            pacote: Pacote(raiz: recursos.appendingPathComponent("pacote")),
            servico: servico(), abrirExterno: abrirExterno)
        casca.webView.pageZoom = zoomSalvo
        self.casca = casca
        NSApp.mainMenu = MenuPrincipal.montar(nome: nome, comVitrine: configuracao() != nil)

        let janela = NSWindow(
            contentRect: casca.webView.frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        janela.title = nome
        janela.contentMinSize = NSSize(width: 900, height: 600)
        janela.isReleasedWhenClosed = false
        janela.contentView = casca.webView
        janela.center()
        janela.setFrameAutosaveName("principal")
        self.janela = janela
        casca.abrir()
        #if ENSAIO
            janela.orderFront(nil)
            ensaio.comecar(casca: casca, janela: janela, pastaDeDados: pastaDeDados())
        #else
            janela.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        #endif
    }

    public func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { janela?.makeKeyAndOrderFront(nil) }
        return true
    }

    public func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: - Menus

    @objc func recarregar(_ sender: Any?) {
        mostrar()
        if casca?.webView.url == nil { casca?.abrir() } else { casca?.webView.reload() }
    }

    @objc func abrirPainel(_ sender: Any?) {
        mostrar()
        casca?.abrir()
    }

    @objc func abrirVitrine(_ sender: Any?) {
        mostrar()
        casca?.abrir("vitrine.html")
    }

    @objc func tamanhoReal(_ sender: Any?) { ajustarZoom(1) }
    @objc func ampliar(_ sender: Any?) { ajustarZoom((casca?.webView.pageZoom ?? 1) + 0.1) }
    @objc func reduzir(_ sender: Any?) { ajustarZoom((casca?.webView.pageZoom ?? 1) - 0.1) }

    private func mostrar() {
        janela?.makeKeyAndOrderFront(nil)
    }

    private func ajustarZoom(_ valor: CGFloat) {
        let zoom = min(max(valor, 0.5), 2)
        casca?.webView.pageZoom = zoom
        UserDefaults.standard.set(Double(zoom), forKey: Self.chaveDeZoom)
    }

    private var zoomSalvo: CGFloat {
        let salvo = UserDefaults.standard.double(forKey: Self.chaveDeZoom)
        return salvo == 0 ? 1 : min(max(salvo, 0.5), 2)
    }

    // MARK: - Dados e serviço

    private func texto(_ chave: String) -> String? {
        pacoteDoApp.localizedInfoDictionary?[chave] as? String
            ?? pacoteDoApp.object(forInfoDictionaryKey: chave) as? String
    }

    private func pastaDeDados() -> URL {
        let identificador = pacoteDoApp.bundleIdentifier ?? Identidade.identificador
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(Identidade.pasta(para: identificador), isDirectory: true)
    }

    private func configuracao() -> ConfiguracaoDoServico? {
        guard let arquivo = pacoteDoApp.url(forResource: "ensaio", withExtension: "json"),
            let dados = try? Data(contentsOf: arquivo)
        else { return nil }
        return try? JSONDecoder().decode(ConfiguracaoDoServico.self, from: dados)
    }

    private func servico() -> any Servico {
        let versoes = VersoesDoApp(
            app: pacoteDoApp.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            contrato: pacoteDoApp.object(forInfoDictionaryKey: "VersaoDoContrato") as? Int ?? 0)
        if let configuracao = configuracao(),
            let cliente = ClienteDaAPI(configuracao: configuracao, versoes: versoes)
        {
            return cliente
        }
        return SemEntrada()
    }

    private func apagarDados() async {
        let dados = WKWebsiteDataStore.default()
        await dados.removeData(
            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        if let identificador = pacoteDoApp.bundleIdentifier {
            UserDefaults.standard.removePersistentDomain(forName: identificador)
        }
        try? FileManager.default.removeItem(at: pastaDeDados())
        print("dados apagados")
        exit(0)
    }
}

/// Compilação sem conta de ensaio: a entrada de verdade é de MC02-02.
private struct SemEntrada: Servico {
    private let falha = ResultadoDoServico.falha(
        codigo: "sem_sessao", mensagem: "A entrada no Mac ainda não está disponível.")

    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico {
        RespostaDoServico(falha)
    }
    func conta(tela: Int) async -> RespostaDoServico { RespostaDoServico(falha) }
    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico { RespostaDoServico(falha) }
}
