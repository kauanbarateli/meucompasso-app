import AppKit
import CoreFoundation
import ShellKit
import WebKit

/// A aparência é uma mensagem local de uma via, independente da porta de dados e da sessão.
@MainActor
final class PonteDeAparencia: NSObject, WKScriptMessageHandler {
    private static let canal = "temaDaJanela"
    private static let chave = "AparenciaDaPagina"
    private weak var atual: WKWebView?
    private let aparencia: AparenciaDaJanela

    init(aparencia: AparenciaDaJanela) {
        self.aparencia = aparencia
    }

    func preparar(_ pagina: WKWebView) {
        atual?.configuration.userContentController.removeScriptMessageHandler(forName: Self.canal)
        atual = pagina
        aparencia.aoPedirTransparencia = { [weak pagina] ligada in
            let valor = ligada ? "true" : "false"
            pagina?.evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('app:transparencia-da-janela',{detail:\(valor)}))",
                completionHandler: nil)
        }
        let guardada = Self.preferenciaSalva()
        aparencia.seguirPreferencias(tema: guardada.tema, transparencia: guardada.transparencia,
                                     reduzirMovimento: guardada.movimento)
        let tema = guardada.tema == .sistema ? "" : "r.setAttribute('data-mc-theme', '\(guardada.tema.rawValue)');"
        let transparencia = guardada.transparencia ? "" : "r.setAttribute('data-mc-sem-transparencia', '');"
        let movimento = guardada.movimento ? "r.setAttribute('data-mc-reduzir-movimento', '');" : ""
        // O WebKit pode desconhecer a redução de transparência. O estado
        // do sistema é independente da escolha persistida da conta.
        let vidro = Self.marcarVidro(aparencia.permiteVidro)
        aparencia.aoMudarDisponibilidade = { [weak pagina] permitido in
            pagina?.evaluateJavaScript(Self.marcarVidro(permitido), completionHandler: nil)
        }
        let trecho = "(function(){var r=document.documentElement;if(r){\(tema)\(transparencia)\(movimento)\(vidro)}})();"
        pagina.configuration.userContentController.addUserScript(
            WKUserScript(source: trecho, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        pagina.configuration.userContentController.add(self, name: Self.canal)
    }

    private static func marcarVidro(_ permitido: Bool) -> String {
        let estado = permitido ? "" : "solido"
        return "document.documentElement?.setAttribute('data-mc-vidro','\(estado)');"
    }

    private static func preferenciaSalva() -> (tema: TemaDaJanela, transparencia: Bool, movimento: Bool) {
        let valor = UserDefaults.standard.dictionary(forKey: chave) ?? [:]
        let tema = (valor["theme"] as? String).flatMap(TemaDaJanela.init(rawValue:)) ?? .sistema
        return (tema, valor["transparency"] as? Bool ?? true, valor["reduce_motion"] as? Bool ?? false)
    }

    func userContentController(_ controller: WKUserContentController, didReceive mensagem: WKScriptMessage) {
        let origem = mensagem.frameInfo.securityOrigin
        guard let atual, mensagem.webView === atual,
            Origem.aceita(esquema: origem.protocol, host: origem.host, porta: origem.port,
                          quadroPrincipal: mensagem.frameInfo.isMainFrame)
        else { return }
        // A página avisa a cada carga. O roteiro injetado guarda o estado do sistema de quando a
        // página foi instalada; sem isto, recarregar depois de uma mudança traria o estado antigo.
        atual.evaluateJavaScript(Self.marcarVidro(aparencia.permiteVidro), completionHandler: nil)
        // A mensagem anterior de tema continua aceita para pacotes da versão anterior.
        if let texto = mensagem.body as? String, let tema = TemaDaJanela(rawValue: texto) {
            aparencia.seguir(tema)
            return
        }
        guard let valor = mensagem.body as? [String: Any],
            Set(valor.keys) == Set(["theme", "transparency", "reduce_motion"]),
            let texto = valor["theme"] as? String, let tema = TemaDaJanela(rawValue: texto),
            let transparencia = valor["transparency"] as? NSNumber,
            CFGetTypeID(transparencia) == CFBooleanGetTypeID(),
            let movimento = valor["reduce_motion"] as? NSNumber,
            CFGetTypeID(movimento) == CFBooleanGetTypeID()
        else { return }
        let limpa: [String: Any] = ["theme": tema.rawValue, "transparency": transparencia.boolValue,
                                    "reduce_motion": movimento.boolValue]
        UserDefaults.standard.set(limpa, forKey: Self.chave)
        aparencia.seguirPreferencias(tema: tema, transparencia: transparencia.boolValue,
                                     reduzirMovimento: movimento.boolValue)
    }
}
