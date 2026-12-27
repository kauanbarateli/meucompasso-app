import AppKit
import ShellKit
import WebKit

/// A aparência é uma mensagem local de uma via, independente da porta de dados e da sessão.
@MainActor
final class PonteDeAparencia: NSObject, WKScriptMessageHandler {
    private static let canal = "temaDaJanela"
    private weak var atual: WKWebView?
    private let aparencia: AparenciaDaJanela

    init(aparencia: AparenciaDaJanela) {
        self.aparencia = aparencia
    }

    func preparar(_ pagina: WKWebView) {
        atual?.configuration.userContentController.removeScriptMessageHandler(forName: Self.canal)
        atual = pagina
        aparencia.seguir(.sistema)
        pagina.configuration.userContentController.add(self, name: Self.canal)
    }

    func userContentController(_ controller: WKUserContentController, didReceive mensagem: WKScriptMessage) {
        let origem = mensagem.frameInfo.securityOrigin
        guard let atual, mensagem.webView === atual,
            Origem.aceita(esquema: origem.protocol, host: origem.host, porta: origem.port,
                          quadroPrincipal: mensagem.frameInfo.isMainFrame),
            let texto = mensagem.body as? String, let tema = TemaDaJanela(rawValue: texto)
        else { return }
        aparencia.seguir(tema)
    }
}
