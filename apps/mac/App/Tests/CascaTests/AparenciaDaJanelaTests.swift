import AppKit
import Combine
import XCTest
@testable import Casca

@MainActor
final class AparenciaDaJanelaTests: XCTestCase {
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

    #if compiler(>=6.2)
        func testCadaPreferenciaMudaNaMesmaJanelaESoltarRestricaoDevolveEscolha() throws {
            guard #available(macOS 26, *) else { throw XCTSkip("O material exige macOS 26.") }
            let ensaio = try montar(vidroDisponivel: true)
            let item = ensaio.aparencia.item
            XCTAssertFalse(ensaio.janela.isOpaque)
            XCTAssertEqual(item.state, .on)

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
            janela: janela, aparencia: aparencia, observador: observador, preferencias: preferencias)
    }
}

@MainActor
private struct EnsaioDeAparencia {
    let janela: NSWindow
    let aparencia: AparenciaDaJanela
    let observador: ObservadorFalso
    let preferencias: UserDefaults
}

@MainActor
private final class ObservadorFalso {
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
