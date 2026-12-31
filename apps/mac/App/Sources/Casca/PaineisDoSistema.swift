import AppKit
import ShellKit
import UniformTypeIdentifiers
import WebKit

/// O que o navegador faz sozinho e a janela do app só faz se alguém implementar: escolher arquivo,
/// imprimir e guardar o arquivo que a própria página criou. Sem isto o botão fica mudo. Nome de
/// arquivo é conteúdo: nada daqui vai para registro.
@MainActor
final class PaineisDoSistema: NSObject, WKScriptMessageHandler {
    static let canal = "paineis"

    /// O WebKit não conta o `accept` do campo, e imprimir não chega a método nenhum: a página diz.
    private static let script = """
        (() => {
          const canal = window.webkit.messageHandlers.paineis;
          window.addEventListener('click', (evento) => {
            const campo = evento.target;
            if (campo instanceof HTMLInputElement && campo.type === 'file') canal.postMessage({ aceita: campo.accept });
          }, true);
          window.print = () => {
            const marcas = document.documentElement.getAttributeNames().filter((nome) => nome.startsWith('data-imprimir'));
            canal.postMessage({ imprimir: marcas });
          };
        })();
        """

    /// O que o campo de arquivo pede.
    struct PedidoDeArquivo: Equatable {
        var varios: Bool
        var tipos: [UTType]
    }

    /// Trocados no teste, que não abre painel do sistema.
    lazy var escolherArquivos: @MainActor (PedidoDeArquivo, NSWindow?) async -> [URL]? = {
        await PaineisDoSistema.painelDeAbrir($0, $1)
    }
    lazy var escolherDestino: @MainActor (String, NSWindow?) async -> URL? = {
        await PaineisDoSistema.painelDeGuardar($0, $1)
    }
    lazy var imprimir: @MainActor (WKWebView, NSWindow?) async -> Void = { [unowned self] in
        await painelDeImprimir($0, $1)
    }

    private weak var casca: Casca?
    private var aceita = ""
    private var imprimindo = false
    private var fimDaImpressao: FimDaImpressao?

    /// Em cada janela web nova, junto da ponte.
    func ligar(_ pagina: WKWebView, a casca: Casca) {
        self.casca = casca
        aceita = ""
        let controle = pagina.configuration.userContentController
        controle.add(self, contentWorld: .page, name: Self.canal)
        controle.addUserScript(
            WKUserScript(source: Self.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func userContentController(
        _ userContentController: WKUserContentController, didReceive mensagem: WKScriptMessage
    ) {
        guard let pagina = mensagem.webView, atende(mensagem.frameInfo, em: pagina),
            let corpo = mensagem.body as? [String: Any]
        else { return }
        if let pedida = corpo["aceita"] as? String {
            aceita = String(pedida.prefix(500))
        } else if let marcas = corpo["imprimir"] as? [String] {
            let validas = marcas.filter { $0.hasPrefix("data-imprimir") }
            Task { await imprimirPagina(pagina, marcas: validas) }
        }
    }

    /// Só o quadro principal do pacote, na janela de agora, e fora de uma saída.
    private func atende(_ quadro: WKFrameInfo, em pagina: WKWebView) -> Bool {
        let origem = quadro.securityOrigin
        guard let casca, pagina === casca.webView, !casca.terminandoSaida else { return false }
        return Origem.aceita(
            esquema: origem.protocol, host: origem.host, porta: origem.port,
            quadroPrincipal: quadro.isMainFrame)
    }

    /// O que a pessoa escolhe num painel vale para a página e a conta que o abriram.
    private func mesmaPagina(_ pagina: WKWebView) -> @MainActor () -> Bool {
        let (tela, conta) = (casca?.tela, casca?.conta)
        return { [weak self, weak pagina] in
            guard let casca = self?.casca, let pagina else { return false }
            return casca.webView === pagina && casca.tela == tela && casca.conta == conta
                && !casca.terminandoSaida
        }
    }

    func escolher(varios: Bool, de quadro: WKFrameInfo, em pagina: WKWebView) async -> [URL]? {
        let tipos = Self.tipos(aceita)
        aceita = ""
        guard atende(quadro, em: pagina) else { return nil }
        let aindaVale = mesmaPagina(pagina)
        let escolhidos = await escolherArquivos(PedidoDeArquivo(varios: varios, tipos: tipos), pagina.window)
        return aindaVale() ? escolhidos : nil
    }

    /// Só o arquivo que a própria página montou na memória.
    func baixa(_ acao: WKNavigationAction, de pagina: WKWebView) -> Bool {
        acao.request.url?.scheme == "blob" && atende(acao.sourceFrame, em: pagina)
    }

    func destino(_ nome: String, de pagina: WKWebView?) async -> URL? {
        guard let pagina, pagina === casca?.webView else { return nil }
        let aindaVale = mesmaPagina(pagina)
        guard let escolhido = await escolherDestino(nome, pagina.window), aindaVale() else { return nil }
        // O painel já perguntou se é para substituir, e o WebKit não grava por cima.
        try? FileManager.default.removeItem(at: escolhido)
        return escolhido
    }

    /// A tela desfaz o modo de impressão assim que `print` volta, e aqui o painel abre depois:
    /// as marcas `data-imprimir…` voltam enquanto ele está aberto, e só o que a impressão mostra sai.
    private func imprimirPagina(_ pagina: WKWebView, marcas: [String]) async {
        guard !imprimindo else { return }
        imprimindo = true
        defer { imprimindo = false }
        let aindaVale = mesmaPagina(pagina)
        await marcar(pagina, marcas, ligadas: true)
        guard aindaVale() else { return }
        await imprimir(pagina, pagina.window)
        await marcar(pagina, marcas, ligadas: false)
    }

    private func marcar(_ pagina: WKWebView, _ marcas: [String], ligadas: Bool) async {
        _ = try? await pagina.callAsyncJavaScript(
            "marcas.forEach((m) => document.documentElement.toggleAttribute(m, ligadas)); return true;",
            arguments: ["marcas": marcas, "ligadas": ligadas], contentWorld: .page)
    }

    /// `accept` em tipos do sistema. Um item que o sistema não conhece libera a escolha toda.
    static func tipos(_ aceita: String) -> [UTType] {
        let itens = aceita.split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
            .filter { !$0.isEmpty }
        let tipos = itens.compactMap { item -> UTType? in
            if item.hasPrefix(".") { return UTType(filenameExtension: String(item.dropFirst())) }
            if item == "image/*" { return .image }
            return item.hasSuffix("/*") ? nil : UTType(mimeType: item)
        }
        return tipos.count == itens.count ? tipos : []
    }

    private static func painelDeAbrir(_ pedido: PedidoDeArquivo, _ janela: NSWindow?) async -> [URL]? {
        guard let janela else { return nil }
        let painel = NSOpenPanel()
        painel.canChooseFiles = true
        painel.canChooseDirectories = false
        painel.allowsMultipleSelection = pedido.varios
        if !pedido.tipos.isEmpty { painel.allowedContentTypes = pedido.tipos }
        return await painel.beginSheetModal(for: janela) == .OK ? painel.urls : nil
    }

    private static func painelDeGuardar(_ nome: String, _ janela: NSWindow?) async -> URL? {
        guard let janela else { return nil }
        let painel = NSSavePanel()
        painel.nameFieldStringValue = nome
        return await painel.beginSheetModal(for: janela) == .OK ? painel.url : nil
    }

    private func painelDeImprimir(_ pagina: WKWebView, _ janela: NSWindow?) async {
        guard let janela, let ajustes = NSPrintInfo.shared.copy() as? NSPrintInfo else { return }
        let operacao = pagina.printOperation(with: ajustes)
        // Sem moldura, a impressão do WebKit sai em branco.
        operacao.view?.frame = pagina.bounds
        let fim = FimDaImpressao()
        fimDaImpressao = fim
        await withCheckedContinuation { continuacao in
            fim.continuacao = continuacao
            operacao.runModal(
                for: janela, delegate: fim,
                didRun: #selector(FimDaImpressao.terminou(_:success:contextInfo:)), contextInfo: nil)
        }
        fimDaImpressao = nil
    }

    /// `target=_blank` para o aceite dos textos: a tela é do serviço, não do pacote.
    static func pedeOAceite(_ url: URL) -> Bool {
        url.scheme == Identidade.esquemaDoPacote && url.host == Identidade.hostDoPacote && url.path == "/aceite"
    }
}

@MainActor
private final class FimDaImpressao: NSObject {
    var continuacao: CheckedContinuation<Void, Never>?

    @objc func terminou(_ operacao: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        continuacao?.resume()
        continuacao = nil
    }
}

extension Casca: WKDownloadDelegate {
    /// Sem este método, o campo de arquivo não abre nada.
    public func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? {
        await paineis.escolher(varios: parameters.allowsMultipleSelection, de: frame, em: webView)
    }

    public func webView(
        _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
    ) {
        download.delegate = self
    }

    public func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String
    ) async -> URL? {
        await paineis.destino(suggestedFilename, de: download.webView)
    }
}
