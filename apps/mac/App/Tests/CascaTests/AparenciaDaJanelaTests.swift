import AppKit
import Combine
import WebKit
import XCTest
@testable import Casca

@MainActor
final class AparenciaDaJanelaTests: XCTestCase {
    func testDesfoqueCobreTodaAJanelaMesmoSemFocoEAposTrocarAPagina() throws {
        let pagina = WKWebView(frame: NSRect(x: 0, y: 0, width: 1000, height: 680))
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: pagina, autosave: nil)
        let moldura = try XCTUnwrap(MolduraDaJanela(janela: janela, pagina: pagina))
        let raiz = try XCTUnwrap(janela.contentView)
        let fundo = try XCTUnwrap(raiz.subviews.first)
        let nova = WKWebView(frame: pagina.frame)

        for comFoco in [true, false] {
            if !comFoco {
                moldura.substituir(pagina, por: nova)
                janela.setContentSize(NSSize(width: 950, height: 720))
            }
            moldura.atualizarTitulo(janela, comFoco: comFoco)
            janela.layoutIfNeeded()
            XCTAssertTrue(raiz.subviews.last === (comFoco ? pagina : nova))
            XCTAssertEqual(fundo.frame, raiz.bounds)
            #if compiler(>=6.2)
                if #available(macOS 26, *) {
                    let vidro = try XCTUnwrap(fundo as? NSGlassEffectView)
                    XCTAssertEqual(vidro.style, .clear)
                    XCTAssertEqual(vidro.cornerRadius, 0)
                }
            #endif
            // Cada fração retirada do material revela a mesma fração sem desfoque.
            XCTAssertEqual(fundo.alphaValue, 1)
        }
    }

    #if compiler(>=6.2)
        func testCorPassaSoPeloMaterialEPreferenciaRespeitaAsDuasRestricoes() throws {
            guard #available(macOS 26, *) else { throw XCTSkip("O material exige macOS 26.") }
            let ensaio = try montar()
            let pagina = NSView()
            let fundo = NSView()
            ensaio.aparencia.acompanhar(pagina: pagina, fundo: fundo)

            for tema in [TemaDaJanela.claro, .grafite] {
                for ligada in [true, false] {
                    ensaio.aparencia.seguirPreferencias(tema: tema, transparencia: ligada, reduzirMovimento: false)
                    for acesso in [
                        AcessibilidadeDaJanela(), .init(reduzirTransparencia: true),
                        .init(aumentarContraste: true), .init(),
                    ] {
                        ensaio.observador.enviar(acesso)
                        let solido = !ligada || acesso.reduzirTransparencia || acesso.aumentarContraste
                        XCTAssertEqual(ensaio.janela.isOpaque, solido)
                        XCTAssertEqual(ensaio.janela.backgroundColor.alphaComponent, solido ? 1 : 0)
                        XCTAssertEqual(fundo.isHidden, solido)
                        XCTAssertEqual(fundo.alphaValue, 1)
                        XCTAssertEqual(pagina.alphaValue, solido ? 1 : 0.88, accuracy: 0.001)
                        XCTAssertEqual(ensaio.preferencias.object(forKey: "TransparenciaDaJanela") as? Bool, ligada)
                    }
                }
            }
        }
    #endif

    func testSistemaSemVidroMantemTituloSolidoEMenuExplica() throws {
        let ensaio = try montar(vidroDisponivel: false)
        XCTAssertTrue(ensaio.janela.isOpaque)
        XCTAssertFalse(ensaio.aparencia.item.isEnabled)
        XCTAssertEqual(ensaio.aparencia.item.state, .off)
        XCTAssertTrue(ensaio.aparencia.item.title.contains("macOS"))
    }

    func testSistemaAnteriorCaiNoSolidoPelaDisponibilidadeRealDaAPI() throws {
        if #available(macOS 26, *) { throw XCTSkip("Prova para um macOS anterior ao 26.") }

        let ensaio = try montar()
        XCTAssertTrue(ensaio.janela.isOpaque)
        XCTAssertFalse(ensaio.aparencia.item.isEnabled)
        XCTAssertEqual(ensaio.aparencia.item.state, .off)
        XCTAssertTrue(ensaio.aparencia.item.title.contains("macOS"))
    }

    func testFonteDoSistemaRecebeAvisoDaCentralDoWorkspace() async throws {
        var recebeu = false
        let observacao = FonteDeAcessibilidadeDaJanela.sistema.observar { recebeu = true }
        defer { observacao.cancel() }

        NSWorkspace.shared.notificationCenter.post(
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: NSWorkspace.shared)
        for _ in 0..<30 where !recebeu { try await Task.sleep(for: .milliseconds(20)) }

        XCTAssertTrue(recebeu)
    }

    #if compiler(>=6.2)
        func testMaterialMudaVisibilidadeECoresConformeTemaERestricoes() throws {
            guard #available(macOS 26, *) else { throw XCTSkip("O material exige macOS 26.") }
            let ensaio = try montar()
            let vidro = try XCTUnwrap(ensaio.faixa.subviews.first as? NSGlassEffectView)
            for (tema, esperado) in [(TemaDaJanela.claro, [245, 246, 246]), (.grafite, [21, 22, 24])] {
                ensaio.aparencia.seguir(tema)
                XCTAssertFalse(vidro.isHidden)
                XCTAssertEqual(ensaio.janela.backgroundColor.alphaComponent, 0)
                let aparencia = try XCTUnwrap(ensaio.janela.appearance)
                let tinta = try XCTUnwrap(sRGB(vidro.tintColor, em: aparencia))
                confereCor(tinta, rgb: esperado, alfa: 0.85)

                ensaio.observador.enviar(AcessibilidadeDaJanela(reduzirTransparencia: true))
                XCTAssertTrue(vidro.isHidden)
                let fundo = try XCTUnwrap(sRGB(ensaio.janela.backgroundColor, em: aparencia))
                confereCor(fundo, rgb: esperado, alfa: 1)

                ensaio.observador.enviar(AcessibilidadeDaJanela())
                XCTAssertFalse(vidro.isHidden)
                XCTAssertEqual(ensaio.janela.backgroundColor.alphaComponent, 0)
            }
        }

        private func sRGB(_ cor: NSColor?, em aparencia: NSAppearance) -> NSColor? {
            var resolvida: NSColor?
            aparencia.performAsCurrentDrawingAppearance { resolvida = cor?.usingColorSpace(.sRGB) }
            return resolvida
        }

        private func confereCor(_ cor: NSColor, rgb: [Int], alfa: CGFloat) {
            XCTAssertEqual(cor.redComponent, CGFloat(rgb[0]) / 255, accuracy: 0.005)
            XCTAssertEqual(cor.greenComponent, CGFloat(rgb[1]) / 255, accuracy: 0.005)
            XCTAssertEqual(cor.blueComponent, CGFloat(rgb[2]) / 255, accuracy: 0.005)
            XCTAssertEqual(cor.alphaComponent, alfa, accuracy: 0.005)
        }

        func testMenuPedeAEscolhaDaContaAntesDeGravar() throws {
            guard #available(macOS 26, *) else { throw XCTSkip("O material exige macOS 26.") }
            let ensaio = try montar(vidroDisponivel: true)
            let item = ensaio.aparencia.item
            var pedida: Bool?
            ensaio.aparencia.aoPedirTransparencia = { pedida = $0 }
            let acao = try XCTUnwrap(item.action)
            XCTAssertTrue(NSApplication.shared.sendAction(acao, to: item.target, from: item))
            XCTAssertEqual(pedida, false)
            XCTAssertEqual(item.state, .on)
            ensaio.aparencia.seguirPreferencias(tema: .sistema, transparencia: false, reduzirMovimento: false)
            XCTAssertEqual(item.state, .off)
        }

        func testCadaPreferenciaMudaNaMesmaJanelaESoltarRestricaoDevolveEscolha() throws {
            guard #available(macOS 26, *) else { throw XCTSkip("O material exige macOS 26.") }
            let ensaio = try montar(vidroDisponivel: true)
            let item = ensaio.aparencia.item
            XCTAssertFalse(ensaio.janela.isOpaque)
            XCTAssertEqual(item.state, .on)
            // O item vale para a janela inteira, e o nome diz isso.
            XCTAssertEqual(item.title, "Transparência da janela")

            ensaio.observador.enviar(AcessibilidadeDaJanela(reduzirTransparencia: true))
            XCTAssertTrue(ensaio.janela.isOpaque)
            XCTAssertFalse(item.isEnabled)
            XCTAssertEqual(item.state, .off)
            XCTAssertTrue(item.title.contains("Reduzir transparência"))

            ensaio.observador.enviar(AcessibilidadeDaJanela(aumentarContraste: true))
            XCTAssertTrue(ensaio.janela.isOpaque)
            XCTAssertFalse(item.isEnabled)
            XCTAssertTrue(item.title.contains("Aumentar contraste"))

            ensaio.observador.enviar(AcessibilidadeDaJanela(reduzirMovimento: true))
            XCTAssertFalse(ensaio.janela.isOpaque)
            XCTAssertTrue(item.isEnabled)
            XCTAssertEqual(item.state, .on)
            XCTAssertEqual(ensaio.janela.animationBehavior, .none)

            ensaio.observador.enviar(AcessibilidadeDaJanela())
            XCTAssertEqual(ensaio.janela.animationBehavior, .default)

            let acao = try XCTUnwrap(item.action)
            XCTAssertTrue(NSApplication.shared.sendAction(acao, to: item.target, from: item))
            XCTAssertEqual(item.state, .off)
            XCTAssertTrue(ensaio.janela.isOpaque)
            XCTAssertEqual(ensaio.preferencias.object(forKey: "TransparenciaDaJanela") as? Bool, false)

            ensaio.observador.enviar(AcessibilidadeDaJanela(aumentarContraste: true))
            ensaio.observador.enviar(AcessibilidadeDaJanela())
            XCTAssertEqual(item.state, .off)
            XCTAssertTrue(ensaio.janela.isOpaque)
        }
    #endif

    private func montar(vidroDisponivel: Bool = true) throws -> EnsaioDeAparencia {
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: NSView(), autosave: nil)
        let faixa = NSView()
        let observador = ObservadorFalso()
        let nome = "janela-ensaio-\(UUID())"
        let preferencias = try XCTUnwrap(UserDefaults(suiteName: nome))
        addTeardownBlock { UserDefaults(suiteName: nome)?.removePersistentDomain(forName: nome) }
        let aparencia = AparenciaDaJanela(
            janela: janela, faixa: faixa, preferencias: preferencias, fonte: observador.fonte,
            vidroDisponivel: vidroDisponivel)
        return EnsaioDeAparencia(
            janela: janela, faixa: faixa, aparencia: aparencia, observador: observador, preferencias: preferencias)
    }
}

@MainActor
private struct EnsaioDeAparencia {
    let janela: NSWindow
    let faixa: NSView
    let aparencia: AparenciaDaJanela
    let observador: ObservadorFalso
    let preferencias: UserDefaults
}

@MainActor
final class ObservadorFalso {
    private var atual = AcessibilidadeDaJanela()
    private var mudou: (@MainActor @Sendable () -> Void)?

    var fonte: FonteDeAcessibilidadeDaJanela {
        FonteDeAcessibilidadeDaJanela(ler: { self.atual }, observar: { mudou in
            self.mudou = mudou
            return AnyCancellable {}
        })
    }

    func enviar(_ estado: AcessibilidadeDaJanela) {
        atual = estado
        mudou?()
    }
}
