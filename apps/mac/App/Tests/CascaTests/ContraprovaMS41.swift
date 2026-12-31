import AppKit
import Combine
import XCTest
@testable import Casca

@MainActor
final class ContraprovaMS41: XCTestCase {
    func testContaSistemaETrocaDePaginaNosDoisTemas() throws {
        let nome = "Ensaio-janela-\(UUID())"
        let prefs = try XCTUnwrap(UserDefaults(suiteName: nome))
        let monitor = Monitor()
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: NSView(), autosave: nil)
        let faixa = NSView()
        let aparencia = AparenciaDaJanela(janela: janela, faixa: faixa, preferencias: prefs, fonte: monitor.fonte)
        let fundo = NSVisualEffectView()
        var allowed = aparencia.permiteVidro
        aparencia.aoMudarDisponibilidade = { allowed = $0 }
        for tema in [TemaDaJanela.claro, .grafite, .sistema] {
            for conta in [true, false] {
                aparencia.seguirPreferencias(tema: tema, transparencia: conta, reduzirMovimento: false)
                for acesso in [AcessibilidadeDaJanela(), .init(reduzirTransparencia: true), .init(aumentarContraste: true), .init(reduzirMovimento: true), .init()] {
                    let pagina = NSView()
                    aparencia.acompanhar(pagina: pagina, fundo: fundo)
                    monitor.trocar(acesso)
                    let solido: Bool
                    if #available(macOS 26, *) {
                        solido = !conta || acesso.reduzirTransparencia || acesso.aumentarContraste
                    } else {
                        solido = true
                    }
                    XCTAssertEqual(allowed, aparencia.permiteVidro)
                    XCTAssertEqual(allowed && conta, !solido)
                    XCTAssertEqual(janela.isOpaque, solido)
                    XCTAssertEqual(fundo.isHidden, solido)
                    XCTAssertEqual(pagina.alphaValue, solido ? 1 : 0.82, accuracy: 0.001)
                    XCTAssertEqual(janela.backgroundColor.alphaComponent, solido ? 1 : 0)
                    XCTAssertEqual(aparencia.item.state, solido ? .off : .on)
                    XCTAssertEqual(prefs.object(forKey: "TransparenciaDaJanela") as? Bool, conta)
                    XCTAssertEqual(janela.animationBehavior, acesso.reduzirMovimento ? .none : .default)
                    if let vidro = faixa.subviews.first { XCTAssertEqual(vidro.isHidden, solido) }
                }
            }
        }
    }
}

@MainActor
private final class Monitor {
    private var estado = AcessibilidadeDaJanela()
    private var avisar: (@MainActor @Sendable () -> Void)?
    var fonte: FonteDeAcessibilidadeDaJanela {
        FonteDeAcessibilidadeDaJanela(ler: { self.estado }, observar: { mudou in
            self.avisar = mudou
            return AnyCancellable {}
        })
    }
    func trocar(_ novo: AcessibilidadeDaJanela) {
        estado = novo
        avisar?()
    }
}
