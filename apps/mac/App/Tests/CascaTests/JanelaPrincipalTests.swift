import AppKit
import WebKit
import XCTest
@testable import Casca

#if ENSAIO
    /// Pergunta numa linha nova por seletor, sem bloco do Swift. Com um bloco, o ensaio caía no
    /// macOS 15, na conferência do ator principal, depois que o alvo ganhou outro arquivo de ensaio
    /// com janela.
    private final class PerguntaDeOutraLinha: NSObject, @unchecked Sendable {
        let janela: NSObject
        let esperado: Bool
        let respondeu: XCTestExpectation

        init(_ janela: NSObject, esperado: Bool, respondeu: XCTestExpectation) {
            (self.janela, self.esperado, self.respondeu) = (janela, esperado, respondeu)
        }

        @objc func perguntar() {
            XCTAssertFalse(Thread.isMainThread)
            // Pelo Objective-C, como o WebKit pergunta.
            XCTAssertEqual(janela.value(forKey: "isKeyWindow") as? Bool, esperado)
            XCTAssertEqual(janela.value(forKey: "isMainWindow") as? Bool, esperado)
            respondeu.fulfill()
        }
    }
#endif

@MainActor
final class JanelaPrincipalTests: XCTestCase {
    // Os membros só existem na compilação de ensaio: `swift test -Xswiftc -DENSAIO`.
    #if ENSAIO
        func testDizerSeEstaAtivaDeForaDaLinhaPrincipalNaoDerruba() {
            let conteudo = NSView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
            let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: conteudo, autosave: nil)
            // Sem ir à tela ela não é a ativa; com o interruptor do ensaio, diz que é.
            for ligado in [false, true] {
                janela.comoAtivaNoEnsaio = ligado
                let respondeu = expectation(description: "respondeu fora da linha principal")
                let pergunta = PerguntaDeOutraLinha(janela, esperado: ligado, respondeu: respondeu)
                Thread.detachNewThreadSelector(#selector(PerguntaDeOutraLinha.perguntar), toTarget: pergunta, with: nil)
                wait(for: [respondeu], timeout: 5)
            }
        }
    #endif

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
        let tela = NSRect(x: 0, y: 0, width: 1440, height: 900)
        let chave = "janela-ensaio-\(UUID())"
        defer { NSWindow.removeFrame(usingName: chave) }

        let salvo = NSRect(x: tela.minX + 20, y: tela.minY + 20, width: 1000, height: 700)
        let anterior = NSWindow(contentRect: salvo, styleMask: [.borderless], backing: .buffered, defer: true)
        anterior.saveFrame(usingName: chave)

        let conteudo = NSView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: conteudo, autosave: chave, telas: [tela])

        XCTAssertEqual(janela.frame, salvo)
    }

    func testCincoAberturasComMolduraPreservamPosicaoETamanho() throws {
        let tela = NSRect(x: 0, y: 0, width: 1440, height: 900)
        let chave = "janela-ensaio-\(UUID())"
        defer { NSWindow.removeFrame(usingName: chave) }
        let quadro = NSRect(x: tela.minX + 20, y: tela.minY + 20, width: 1000, height: 700)
        let anterior = NSWindow(contentRect: quadro, styleMask: [.borderless], backing: .buffered, defer: true)
        anterior.saveFrame(usingName: chave)

        for abertura in 1...5 {
            let pagina = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
            let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: pagina, autosave: chave, telas: [tela])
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
        let tela = NSRect(x: 0, y: 0, width: 1024, height: 700)
        let padrao = JanelaPrincipal.montar(nome: "Ensaio", conteudo: NSView(frame: conteudo), autosave: nil, telas: [tela])
        for valor in ["100 100 nan 700 0 0 1440 900", 42] as [Any] {
            let chave = "janela-ensaio-\(UUID())"
            defer { NSWindow.removeFrame(usingName: chave) }
            UserDefaults.standard.set(valor, forKey: "NSWindow Frame \(chave)")

            let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: NSView(frame: conteudo), autosave: chave, telas: [tela])

            XCTAssertEqual(janela.frame.size, padrao.frame.size)
            janela.setFrameAutosaveName("")
        }
    }

    func testPrimeiraAberturaCabeEmTelasBaixas() {
        let conteudo = NSRect(x: 0, y: 0, width: 1280, height: 820)
        for tela in [NSRect(x: 0, y: 0, width: 1024, height: 700),
                     NSRect(x: 0, y: 0, width: 1440, height: 800)] {
            let janela = JanelaPrincipal.montar(
                nome: "Ensaio", conteudo: NSView(frame: conteudo), autosave: nil, telas: [tela])
            XCTAssertTrue(tela.contains(janela.frame), "\(janela.frame) em \(tela)")
            XCTAssertGreaterThanOrEqual(janela.contentRect(forFrameRect: janela.frame).width, 900)
            XCTAssertGreaterThanOrEqual(janela.contentRect(forFrameRect: janela.frame).height, 600)
        }
    }

    func testMontarEnquadraAPosicaoNaAreaDisponivel() throws {
        let tela = NSRect(x: 0, y: 0, width: 1440, height: 900)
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
