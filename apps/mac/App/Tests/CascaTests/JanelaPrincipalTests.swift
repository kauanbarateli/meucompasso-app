import AppKit
import XCTest
@testable import Casca

@MainActor
final class JanelaPrincipalTests: XCTestCase {
    func testJanelaComecaComMinimoENavegacaoNativa() {
        let conteudo = NSView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: conteudo, autosave: nil)

        XCTAssertEqual(janela.contentMinSize, NSSize(width: 900, height: 600))
        XCTAssertTrue(janela.contentView === conteudo)
        XCTAssertTrue(janela.collectionBehavior.contains(.fullScreenPrimary))
        XCTAssertNotNil(janela.standardWindowButton(.closeButton))
        XCTAssertNotNil(janela.standardWindowButton(.miniaturizeButton))
        XCTAssertNotNil(janela.standardWindowButton(.zoomButton))
    }

    func testRestauraTamanhoEPosicaoGravados() throws {
        let tela = try XCTUnwrap(NSScreen.screens.first?.visibleFrame)
        try XCTSkipIf(tela.width < 1020 || tela.height < 720, "A tela não comporta o quadro de ensaio.")
        let chave = "janela-ensaio-\(UUID())"
        defer { NSWindow.removeFrame(usingName: chave) }

        let salvo = NSRect(x: tela.minX + 20, y: tela.minY + 20, width: 1000, height: 700)
        let anterior = NSWindow(contentRect: salvo, styleMask: [.borderless], backing: .buffered, defer: true)
        anterior.saveFrame(usingName: chave)

        let conteudo = NSView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: conteudo, autosave: chave)

        XCTAssertEqual(janela.frame, salvo)
    }

    func testJanelaVoltaParaAreaVisivelQuandoMonitorSome() {
        let tela = NSRect(x: 0, y: 24, width: 1440, height: 850)
        let salvo = NSRect(x: 1600, y: 70, width: 1100, height: 730)

        let ajustado = JanelaPrincipal.enquadrar(salvo, em: [tela])

        XCTAssertTrue(tela.contains(ajustado))
        XCTAssertEqual(ajustado.size, salvo.size)
    }
}
