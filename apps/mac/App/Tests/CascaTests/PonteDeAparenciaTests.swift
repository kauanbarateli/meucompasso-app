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

    #if compiler(>=6.2)
        func testRecarregarDepoisDeMudarOSistemaMantemOVidroAtual() async throws {
            guard #available(macOS 26, *) else { throw XCTSkip("O material exige macOS 26.") }
            let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: pasta) }
            try Data("<!doctype html><p>Ensaio</p>".utf8).write(to: pasta.appendingPathComponent("index.html"))
            let nome = "ponte-ensaio-\(UUID())"
            let preferencias = try XCTUnwrap(UserDefaults(suiteName: nome))
            defer { preferencias.removePersistentDomain(forName: nome) }

            let casca = Casca(pacote: Pacote(raiz: pasta), servico: ServicoFalso(), entrada: EntradaFalsa(),
                             dados: .nonPersistent(), abrirExterno: { _ in })
            let pagina = casca.webView
            let janela = JanelaPrincipal.montar(nome: "Ensaio", conteudo: pagina, autosave: nil)
            let observador = ObservadorFalso()
            let aparencia = AparenciaDaJanela(
                janela: janela, faixa: NSView(), preferencias: preferencias, fonte: observador.fonte)
            let ponte = PonteDeAparencia(aparencia: aparencia)
            ponte.preparar(pagina)
            casca.abrir()
            try await esperar { pagina.url?.scheme == "pacote" && !pagina.isLoading }
            let inicial = try await vidro(em: pagina)
            XCTAssertEqual(inicial, "")

            observador.enviar(AcessibilidadeDaJanela(reduzirTransparencia: true))
            _ = try await pagina.callAsyncJavaScript("window.antesDaRecarga = true", contentWorld: .page)
            pagina.reload()
            var recarregou = false
            for _ in 0..<100 where !recarregou {
                try await Task.sleep(for: .milliseconds(25))
                let nova = try? await pagina.callAsyncJavaScript(
                    "return window.antesDaRecarga !== true && document.readyState === 'complete'",
                    contentWorld: .page) as? Bool
                recarregou = nova == true
            }
            XCTAssertTrue(recarregou)

            // O pacote manda esta mensagem sempre que carrega.
            _ = try await pagina.callAsyncJavaScript(
                "window.webkit.messageHandlers.temaDaJanela.postMessage('sistema')", contentWorld: .page)
            var atual = try await vidro(em: pagina)
            for _ in 0..<100 where atual != "solido" {
                try await Task.sleep(for: .milliseconds(25))
                atual = try await vidro(em: pagina)
            }
            XCTAssertEqual(atual, "solido")
            XCTAssertTrue(janela.isOpaque)
        }

        private func vidro(em pagina: WKWebView) async throws -> String? {
            try await pagina.callAsyncJavaScript(
                "return document.documentElement.getAttribute('data-mc-vidro')", contentWorld: .page) as? String
        }
    #endif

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
