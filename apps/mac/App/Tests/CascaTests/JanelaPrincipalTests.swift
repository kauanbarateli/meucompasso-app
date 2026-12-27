import AppKit
import WebKit
import XCTest
@testable import Casca

@MainActor
final class JanelaPrincipalTests: XCTestCase {
    func testJanelaComecaComMinimoENavegacaoNativa() {
        let conteudo = NSView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: conteudo, autosave: nil)

        XCTAssertEqual(janela.contentMinSize, NSSize(width: 900, height: 600))
        XCTAssertFalse(janela.isRestorable)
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

    func testCincoAberturasComMolduraPreservamPosicaoETamanho() throws {
        let tela = try XCTUnwrap(NSScreen.screens.first?.visibleFrame)
        try XCTSkipIf(tela.width < 1020 || tela.height < 720, "A tela não comporta o quadro de ensaio.")
        let chave = "janela-ensaio-\(UUID())"
        defer { NSWindow.removeFrame(usingName: chave) }
        let quadro = NSRect(x: tela.minX + 20, y: tela.minY + 20, width: 1000, height: 700)
        let anterior = NSWindow(contentRect: quadro, styleMask: [.borderless], backing: .buffered, defer: true)
        anterior.saveFrame(usingName: chave)

        for abertura in 1...5 {
            let pagina = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
            let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: pagina, autosave: chave)
            _ = try XCTUnwrap(janela.instalarAparencia(para: pagina))
            janela.layoutIfNeeded()
            XCTAssertEqual(janela.frame, quadro, "abertura \(abertura)")
            janela.setFrameAutosaveName("")
        }
    }

    func testRedimensionarComMolduraMantemAreaUtilMinima() throws {
        let pagina = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: pagina, autosave: nil)
        _ = try XCTUnwrap(janela.instalarAparencia(para: pagina))

        janela.setContentSize(NSSize(width: 300, height: 200))
        janela.layoutIfNeeded()

        XCTAssertEqual(pagina.frame.size, NSSize(width: 900, height: 600))
    }

    func testPreferenciaAdulteradaAbreNoTamanhoPadrao() {
        let conteudo = NSRect(x: 0, y: 0, width: 1280, height: 820)
        let padrao = JanelaPrincipal.montar(nome: "Ensaio", conteudo: NSView(frame: conteudo), autosave: nil)
        for valor in ["100 100 nan 700 0 0 1440 900", 42] as [Any] {
            let chave = "janela-ensaio-\(UUID())"
            defer { NSWindow.removeFrame(usingName: chave) }
            UserDefaults.standard.set(valor, forKey: "NSWindow Frame \(chave)")

            let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: NSView(frame: conteudo), autosave: chave)

            XCTAssertEqual(janela.frame.size, padrao.frame.size)
            janela.setFrameAutosaveName("")
        }
    }

    func testMontarEnquadraAPosicaoNaAreaDisponivel() throws {
        let tela = try XCTUnwrap(NSScreen.screens.first?.visibleFrame)
        try XCTSkipIf(tela.width < 1050 || tela.height < 750, "A tela não comporta o quadro de ensaio.")
        let chave = "janela-ensaio-\(UUID())"
        defer { NSWindow.removeFrame(usingName: chave) }
        let salvo = NSRect(x: tela.minX + 20, y: tela.minY + 20, width: 1000, height: 700)
        let disponivel = salvo.offsetBy(dx: 25, dy: 25)
        let anterior = NSWindow(contentRect: salvo, styleMask: [.borderless], backing: .buffered, defer: true)
        anterior.saveFrame(usingName: chave)

        let janela = JanelaPrincipal.montar(
            nome: "Ensaio", conteudo: NSView(frame: salvo), autosave: chave, telas: [disponivel])

        XCTAssertEqual(janela.frame, disponivel)
        janela.setFrameAutosaveName("")
    }

    func testJanelaVoltaParaAreaVisivelQuandoMonitorSome() {
        let tela = NSRect(x: 0, y: 24, width: 1440, height: 850)
        let salvo = NSRect(x: 1600, y: 70, width: 1100, height: 730)

        let ajustado = JanelaPrincipal.enquadrar(salvo, em: [tela])

        XCTAssertTrue(tela.contains(ajustado))
        XCTAssertEqual(ajustado.size, salvo.size)
    }
}
