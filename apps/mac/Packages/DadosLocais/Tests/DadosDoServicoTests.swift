import DadosLocais
import Foundation
import XCTest

final class DadosDoServicoTests: XCTestCase {
    private let raiz = FileManager.default.temporaryDirectory
        .appendingPathComponent("dados-sinteticos", isDirectory: true)
    private let identificador = "br.exemplo.invalid"

    private func dados(_ origem: String?) -> DadosDoServico {
        DadosDoServico(raiz: raiz, origem: origem.flatMap(URL.init(string:)))
    }

    /// O app do publicado não pode achar o item que o anterior criou: ele não abre calado.
    func testOAcessoDeCadaServicoPublicadoTemItemProprio() {
        for local in [nil, "http://localhost:3227", "http://127.0.0.1:3217"] {
            XCTAssertEqual(dados(local).servicoDoAcesso(para: identificador), "br.exemplo.invalid.sessao")
        }
        let publicado = dados("https://servico.exemplo.invalid").servicoDoAcesso(para: identificador)
        // O mesmo resumo que o instalador calcula para saber se já houve entrada.
        XCTAssertEqual(publicado, "br.exemplo.invalid.sessao.6c29eeae0a2aded2")
    }

    /// Quem já usa o app com o serviço deste Mac não perde a cópia nem a fila.
    func testOServicoDesteMacMantemAPastaEAsChavesDeAntes() {
        for origem in ["http://localhost:3227", "http://127.0.0.1:3217", nil] {
            XCTAssertEqual(dados(origem).pasta, raiz, origem ?? "sem serviço")
            XCTAssertEqual(
                dados(origem).servicoDasChaves(para: identificador), "br.exemplo.invalid.dados",
                origem ?? "sem serviço")
        }
    }

    func testCadaServicoPublicadoTemPastaEChavesProprias() {
        let um = dados("https://um.exemplo.invalid")
        let outro = dados("https://outro.exemplo.invalid")
        let local = dados("http://localhost:3227")
        XCTAssertNotEqual(um.pasta, outro.pasta)
        XCTAssertNotEqual(um.pasta, local.pasta)
        XCTAssertEqual(um.pasta.deletingLastPathComponent().lastPathComponent, "servicos")
        XCTAssertNotEqual(
            um.servicoDasChaves(para: identificador), outro.servicoDasChaves(para: identificador))
        XCTAssertNotEqual(
            um.servicoDasChaves(para: identificador), local.servicoDasChaves(para: identificador))
        // O mesmo serviço, escrito de outro jeito, continua sendo o mesmo.
        for igual in ["https://UM.exemplo.invalid", "https://um.exemplo.invalid/", "https://um.exemplo.invalid:443"] {
            XCTAssertEqual(dados(igual), um, igual)
        }
        XCTAssertNotEqual(dados("https://um.exemplo.invalid:8443").pasta, um.pasta)
    }

    /// Os alertas agendados com um serviço não podem tocar depois de o app passar a outro.
    func testDizQuandoOAppPassouAOutroServicoNosDoisSentidos() throws {
        let nome = "dados-do-servico-" + UUID().uuidString
        let preferencias = try XCTUnwrap(UserDefaults(suiteName: nome))
        defer { preferencias.removePersistentDomain(forName: nome) }
        let local = dados("http://localhost:3227")
        let publicado = dados("https://um.exemplo.invalid")
        // Instalação que já existe, sem anotação: era o serviço deste Mac.
        XCTAssertFalse(local.trocouDesdeAUltimaAbertura(preferencias))
        XCTAssertTrue(publicado.trocouDesdeAUltimaAbertura(preferencias))
        XCTAssertFalse(publicado.trocouDesdeAUltimaAbertura(preferencias))
        XCTAssertTrue(local.trocouDesdeAUltimaAbertura(preferencias))
    }
}
