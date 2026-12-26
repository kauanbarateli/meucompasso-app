import os
import ShellKit
import WebKit

/// A janela web do app: serve o pacote pelo esquema próprio, ouve a ponte e decide para onde
/// cada navegação vai. Quem monta entrega de onde vêm os dados e como abrir o que é de fora.
@MainActor
public final class Casca: NSObject {
    public let webView: WKWebView
    private let servico: any Servico
    private let abrirExterno: (URL) -> Void
    /// Só a classe e a contagem: o conteúdo nunca vai para o registro.
    private var recusas = 0
    /// Quantos documentos já foram carregados na janela.
    private var tela = 0
    private let registro = Logger(subsystem: Identidade.identificador, category: "ponte")

    public init(
        pacote: Pacote, servico: any Servico, dados: WKWebsiteDataStore = .default(),
        abrirExterno: @escaping (URL) -> Void
    ) {
        let configuracao = WKWebViewConfiguration()
        configuracao.websiteDataStore = dados
        configuracao.setURLSchemeHandler(ServidorDoPacote(pacote: pacote), forURLScheme: Identidade.esquemaDoPacote)
        configuracao.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: configuracao)
        self.servico = servico
        self.abrirExterno = abrirExterno
        super.init()
        configuracao.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ponte")
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    public func abrir(_ caminho: String = "") {
        guard let url = URL(string: Identidade.inicio + caminho) else { return }
        webView.load(URLRequest(url: url))
    }

    private func decidir(_ url: URL, _ tipo: TipoDeNavegacao, quadroPrincipal: Bool) -> Bool {
        switch PoliticaDeNavegacao.decidir(url, tipo: tipo, quadroPrincipal: quadroPrincipal) {
        case .permitir: return true
        case .abrirNoNavegador: abrirExterno(url)
        case .recusar: registro.notice("navegação recusada")
        }
        return false
    }
}

extension Casca: WKScriptMessageHandlerWithReply {
    public func userContentController(
        _ userContentController: WKUserContentController, didReceive mensagem: WKScriptMessage
    ) async -> (Any?, String?) {
        let origem = mensagem.frameInfo.securityOrigin
        guard
            Origem.aceita(
                esquema: origem.protocol, host: origem.host, porta: origem.port,
                quadroPrincipal: mensagem.frameInfo.isMainFrame)
        else { return recusar(.origemRecusada) }
        switch Ponte.ler(mensagem.body) {
        case .failure(let recusa): return recusar(recusa)
        case .success(.consultar(let nome, let parametros)):
            return (responder(await servico.consultar(nome, parametros: parametros, tela: tela)), nil)
        case .success(.conta):
            return (responder(await servico.conta(tela: tela)), nil)
        case .success(.enviar(let operacao)):
            return (responder(await servico.enviar(operacao, tela: tela)), nil)
        }
    }

    private func responder(_ resposta: RespostaDoServico) -> [String: Any] {
        Ponte.resposta(resposta.resultado, hora: resposta.hora)
    }

    private func recusar(_ recusa: RecusaDaPonte) -> (Any?, String?) {
        recusas += 1
        registro.notice("mensagem recusada: \(recusa.rawValue, privacy: .public) (\(self.recusas))")
        return (nil, recusa.rawValue)
    }
}

extension Casca: WKNavigationDelegate, WKUIDelegate {
    public func webView(
        _ webView: WKWebView, decidePolicyFor acao: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = acao.request.url else { return .cancel }
        // Sem quadro de destino é pedido de janela nova: decide `createWebViewWith`.
        guard let destino = acao.targetFrame else { return .allow }
        let tipo: TipoDeNavegacao = acao.navigationType == .linkActivated ? .clique : .outra
        return decidir(url, tipo, quadroPrincipal: destino.isMainFrame) ? .allow : .cancel
    }

    /// `target=_blank` e `window.open`. Nunca há segunda janela.
    public func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for acao: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = acao.request.url, decidir(url, .janelaNova, quadroPrincipal: true) {
            webView.load(acao.request)
        }
        return nil
    }

    /// Documento novo na janela: o que a tela anterior sabia da conta não vale para ele.
    public func webView(_ webView: WKWebView, didCommit navegacao: WKNavigation!) {
        tela += 1
    }

    /// Sem recarga automática: poderia repetir uma gravação em curso. ⌘R recarrega.
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        registro.error("processo de conteúdo encerrado")
    }
}

/// Entrega os arquivos do pacote. Fora dele não há nada a buscar.
private final class ServidorDoPacote: NSObject, WKURLSchemeHandler {
    private let pacote: Pacote

    init(pacote: Pacote) {
        self.pacote = pacote
    }

    func webView(_ webView: WKWebView, start tarefa: any WKURLSchemeTask) {
        guard let url = tarefa.request.url, let recurso = pacote.recurso(url),
            let resposta = HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: recurso.cabecalhos)
        else {
            tarefa.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        tarefa.didReceive(resposta)
        tarefa.didReceive(recurso.dados)
        tarefa.didFinish()
    }

    func webView(_ webView: WKWebView, stop tarefa: any WKURLSchemeTask) {}
}
