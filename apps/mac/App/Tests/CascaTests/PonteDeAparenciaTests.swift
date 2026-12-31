import AppKit
import ShellKit
import WebKit
import XCTest
@testable import Casca

@MainActor
final class PonteDeAparenciaTests: XCTestCase {
    func testPacoteInformaTemaEContaNovaVoltaAoSistema() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: pasta) }
        try Data("<!doctype html><p>Ensaio</p>".utf8).write(to: pasta.appendingPathComponent("index.html"))

        let arquivo = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("../../../../../contracts/ponte-mac/v1/tema.exemplos.json")
        let exemplos = try JSONDecoder().decode(Exemplos.self, from: Data(contentsOf: arquivo))
        let servico = ServicoFalso()
        let casca = Casca(pacote: Pacote(raiz: pasta), servico: servico, entrada: EntradaFalsa(),
                         dados: .nonPersistent(), abrirExterno: { _ in })
        let pagina = casca.webView
        let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: pagina, autosave: nil)
        _ = try XCTUnwrap(janela.instalarAparencia(para: pagina))
        casca.abrir()
        try await esperar { pagina.url?.scheme == "pacote" && !pagina.isLoading }

        let esperadas: [NSAppearance.Name?] = [nil, .aqua, .darkAqua]
        XCTAssertEqual(exemplos.temas.count, esperadas.count)
        for (tema, esperada) in zip(exemplos.temas, esperadas) {
            _ = try await pagina.callAsyncJavaScript(
                "window.webkit.messageHandlers[canal].postMessage(tema)",
                arguments: ["canal": exemplos.canal, "tema": tema], contentWorld: .page)
            try await esperar { janela.appearance?.name == esperada }
        }

        let pedirConta = "return await window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'conta'})"
        _ = try await pagina.callAsyncJavaScript(pedirConta, contentWorld: .page)
        await servico.passarASer("outra-conta")
        _ = try? await pagina.callAsyncJavaScript(pedirConta, contentWorld: .page)
        try await esperar { casca.webView !== pagina && casca.webView.window === janela }
        XCTAssertNil(janela.appearance)
        XCTAssertNil(pagina.window)
    }

    private struct Exemplos: Decodable {
        let canal: String
        let temas: [String]
    }

    private func esperar(_ condicao: () -> Bool) async throws {
        for _ in 0..<100 {
            if condicao() { return }
            try await Task.sleep(for: .milliseconds(25))
        }
        XCTAssertTrue(condicao())
    }
}
