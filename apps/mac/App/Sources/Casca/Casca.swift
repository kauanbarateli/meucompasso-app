import DadosLocais
import os
import ShellKit
import WebKit

/// A janela web do app: serve o pacote pelo esquema próprio, ouve a ponte e decide para onde
/// cada navegação vai. Quem monta entrega de onde vêm os dados, a entrada e como abrir o que é
/// de fora.
@MainActor
public final class Casca: NSObject {
    /// Troca quando a conta muda: quem precisa da janela web a pede aqui a cada vez.
    public private(set) var webView: WKWebView
    var drive: DriveNoMac?
    private let pacote: Pacote
    private let dados: WKWebsiteDataStore
    /// A conta da última página que a perguntou.
    private var conta: String?
    private let servico: any Servico
    private let copia: (any CopiaNaCasca)?
    private let entrada: any PortaDeEntrada
    /// A tela de aceite do serviço. Nulo sem serviço.
    private let aceite: URL?
    private let abrirExterno: @MainActor (URL) -> Void
    /// Só a classe e a contagem: o conteúdo nunca vai para o registro.
    private var recusas = 0
    /// Quantos documentos já foram carregados na janela.
    private var tela = 0
    private let registro = Logger(subsystem: Identidade.identificador, category: "ponte")

    public init(
        pacote: Pacote, servico: any Servico, entrada: any PortaDeEntrada, aceite: URL? = nil,
        dados: WKWebsiteDataStore = .default(), copia: (any CopiaNaCasca)? = nil,
        abrirExterno: @escaping @MainActor (URL) -> Void
    ) {
        (self.pacote, self.dados) = (pacote, dados)
        webView = Self.janelaWeb(pacote, dados)
        self.servico = servico
        self.entrada = entrada
        self.copia = copia
        self.aceite = aceite
        self.abrirExterno = abrirExterno
        super.init()
        ligar()
    }

    private static func janelaWeb(_ pacote: Pacote, _ dados: WKWebsiteDataStore) -> WKWebView {
        let configuracao = WKWebViewConfiguration()
        configuracao.websiteDataStore = dados
        configuracao.setURLSchemeHandler(ServidorDoPacote(pacote: pacote), forURLScheme: Identidade.esquemaDoPacote)
        configuracao.preferences.javaScriptCanOpenWindowsAutomatically = false
        return WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: configuracao)
    }

    private func ligar() {
        webView.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ponte")
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    /// A conta mudou: a página e o histórico dela saem junto com a janela web que os guardava.
    /// Esconder não bastaria, porque o que sobrasse poderia ser gravado na conta nova.
    private func descartarAPagina() {
        drive?.invalidar()
        let antiga = webView
        antiga.configuration.userContentController.removeAllScriptMessageHandlers()
        (antiga.navigationDelegate, antiga.uiDelegate) = (nil, nil)
        webView = Self.janelaWeb(pacote, dados)
        ligar()
        webView.pageZoom = antiga.pageZoom
        webView.frame = antiga.frame
        if let janela = antiga.window as? JanelaPrincipal {
            janela.substituir(antiga, por: webView)
        } else if let janela = antiga.window, janela.contentView === antiga {
            janela.contentView = webView
            janela.makeFirstResponder(webView)
        }
        abrir()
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
        // Quem perguntou. Trocada a janela enquanto a resposta vinha, nada chega a ela.
        let quemPediu = mensagem.webView
        let resposta = await atender(mensagem.body, de: quemPediu)
        return quemPediu === webView ? resposta : (nil, "janela_descartada")
    }

    private func atender(_ corpo: Any, de quemPediu: WKWebView?) async -> (Any?, String?) {
        switch Ponte.ler(corpo) {
        case .failure(let recusa): return recusar(recusa)
        case .success(.consultar(let nome, let parametros)):
            return (responder(await servico.consultar(nome, parametros: parametros, tela: tela)), nil)
        case .success(.conta):
            let resposta = await servico.conta(tela: tela)
            if case .conta(let atual) = resposta.resultado { seguir(atual, de: quemPediu) }
            return (responder(resposta), nil)
        case .success(.copia(let pedido)):
            guard quemPediu === webView, let copia else { return recusar(.tipoDesconhecido) }
            return (responder(await copia.responder(pedido, tela: tela)), nil)
        case .success(.drive(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            guard let drive else {
                return (Ponte.resposta(.falha(codigo: "indisponivel", mensagem: "Os arquivos ainda não estão disponíveis.")), nil)
            }
            return (responder(await drive.responder(pedido, tela: tela, janela: webView.window)), nil)
        case .success(.diagnostico(let aviso)):
            await servico.diagnosticar(aviso, tela: tela)
            return (Ponte.resposta(.dados(Data("null".utf8))), nil)
        case .success(.enviar(let operacao)):
            return (responder(await servico.enviar(operacao, tela: tela)), nil)
        case .success(.acesso):
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.entrar):
            return await responder(await entrada.entrar(), a: quemPediu)
        case .success(.cancelarEntrada):
            return await responder(await entrada.cancelar(), a: quemPediu)
        case .success(.abrirAceite):
            // O endereço é o do app: a página não diz para onde o navegador vai.
            if let aceite { abrirExterno(aceite) }
            return await responder(await entrada.situacao(), a: quemPediu)
        }
    }

    /// Toda resposta sobre a entrada passa por aqui. Entrando de novo sem recarregar, qualquer uma
    /// delas pode ser a primeira a contar que o acesso agora é de outra conta.
    private func responder(_ situacao: SituacaoDoAcesso, a quemPediu: WKWebView?) async -> (Any?, String?) {
        if situacao.estado == .conectado, let atual = await entrada.conta() {
            seguir(atual, de: quemPediu)
        }
        return (Ponte.resposta(situacao), nil)
    }

    /// Com outra conta, a janela antiga é invalidada antes de qualquer resposta sair.
    private func seguir(_ atual: String, de quemPediu: WKWebView?) {
        // A resposta atrasada de uma janela já trocada não diz mais de quem é a tela.
        guard quemPediu === webView else { return }
        let anterior = conta
        conta = atual
        if anterior != atual { copia?.contaMudou(de: anterior, para: atual) }
        if let anterior, anterior != atual { descartarAPagina() }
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
        let tipo: TipoDeNavegacao =
            switch acao.navigationType {
            case .linkActivated: .clique
            case .backForward: .historico
            default: .outra
            }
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
        guard webView === self.webView else { return }
        tela += 1
        drive?.invalidar()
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
