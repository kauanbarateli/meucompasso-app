import Acesso
import AppKit
@testable import Casca
import Foundation
import ShellKit
import WebKit
import XCTest

/// A chave presa: a leitura que a página pede volta recusada, como no app instalado.
@MainActor
private final class CopiaComChavePresa: CopiaNaCasca {
    var presa = true
    func contaMudou(de anterior: String?, para nova: String?) {}
    func situacao(tela: Int) -> RespostaDoServico { RespostaDoServico(.dados(Data("{}".utf8))) }
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico {
        presa
            ? RespostaDoServico(.falha(codigo: "copia_trancada", mensagem: "A cópia deste Mac está trancada."))
            : RespostaDoServico(.dados(Data("{}".utf8)))
    }
    func pendencias(de titular: String) -> Int? { 0 }
    func apagar(de titular: String) async throws {}
}

@MainActor
final class CapturaComCopiaTrancadaTests: XCTestCase {
    private let aviso = "Falta liberar a chave da cópia deste Mac, em Ajustes."
    private var pasta: URL!
    private var casca: Casca!
    private var copia: CopiaComChavePresa!
    private var entradas = 0

    override func setUp() async throws {
        _ = NSApplication.shared
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(
            at: pasta.appendingPathComponent("assets"), withIntermediateDirectories: true)
        try Data(
            """
            <!doctype html><html><head><meta charset="utf-8"><title>Ensaio</title>
            <script type="module" crossorigin src="/assets/app.js"></script>
            </head><body></body></html>
            """.utf8
        ).write(to: pasta.appendingPathComponent("index.html"))
        try Data("window.pronto = true;".utf8).write(to: pasta.appendingPathComponent("assets/app.js"))
        copia = CopiaComChavePresa()
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: ServicoFalso(), entrada: EntradaFalsa(),
            dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
        entradas = 0
        casca.abrirEntradaDaCaptura = { [weak self] in self?.entradas += 1 }
        casca.abrir()
        for _ in 0..<200 {
            if (try? await js("return window.pronto === true")) as? Bool == true { break }
            try await Task.sleep(for: .milliseconds(25))
        }
        try await pedir("type: 'conta'")
    }

    override func tearDown() async throws {
        try FileManager.default.removeItem(at: pasta)
    }

    func testComAChavePresaACapturaDizOndeLiberar() async throws {
        let janela = JanelaDeCaptura(casca: casca)
        defer { janela.bloquear() }
        try await ler()

        janela.abrir()
        XCTAssertEqual(entradas, 0)
        XCTAssertEqual(janela.aviso.stringValue, aviso)

        janela.texto.string = "Ideia sintética"
        janela.guardar()
        XCTAssertEqual(janela.aviso.stringValue, aviso)
        XCTAssertEqual(janela.texto.string, "Ideia sintética")
    }

    func testAChaveQuePrendeDepoisDaLeituraTambemEDita() async throws {
        let janela = JanelaDeCaptura(casca: casca)
        defer { janela.bloquear() }
        copia.presa = false
        try await ler()
        try await js("window.capturaNativa = async () => 'copia_trancada'")

        janela.abrir()
        XCTAssertEqual(janela.aviso.stringValue, "")
        janela.texto.string = "Ideia sintética"
        janela.guardar()
        for _ in 0..<200 where janela.aviso.stringValue != aviso {
            try await Task.sleep(for: .milliseconds(25))
        }

        XCTAssertEqual(janela.aviso.stringValue, aviso)
        XCTAssertEqual(janela.texto.string, "Ideia sintética")
    }

    func testTrocadaAContaACapturaVoltaAEntrada() async throws {
        let janela = JanelaDeCaptura(casca: casca)
        try await ler()
        casca.conta = "outra-conta"

        janela.abrir()

        XCTAssertEqual(entradas, 1)
    }

    private func ler() async throws {
        try await pedir("type: 'copia', action: 'motorLer', depois: null, revisao: null")
    }

    private func pedir(_ campos: String) async throws {
        try await js(
            "await window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', \(campos)}); return true")
    }

    @discardableResult
    private func js(_ corpo: String) async throws -> Any? {
        try await casca.webView.callAsyncJavaScript(corpo, contentWorld: .page)
    }
}
