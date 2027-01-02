import Foundation
import ShellKit
import XCTest

final class NavegacaoTests: XCTestCase {
    private func decidir(_ texto: String, _ tipo: TipoDeNavegacao = .clique, principal: Bool = true)
        -> DecisaoDeNavegacao
    {
        PoliticaDeNavegacao.decidir(URL(string: texto)!, tipo: tipo, quadroPrincipal: principal)
    }

    func testSoOPacoteAbreNaJanela() {
        XCTAssertEqual(decidir("pacote://app/"), .permitir)
        XCTAssertEqual(decidir("pacote://app/vitrine/vitrine.html", .outra), .permitir)
        XCTAssertEqual(decidir("pacote://app/#entrada", .outra), .permitir)
    }

    func testLinkExternoAcionadoVaiAoNavegadorDoSistema() {
        for url in ["https://exemplo.invalid/a", "http://127.0.0.1:3201/", "mailto:ana@exemplo.invalid"] {
            XCTAssertEqual(decidir(url), .abrirNoNavegador, url)
            XCTAssertEqual(decidir(url, .janelaNova), .abrirNoNavegador, url)
        }
    }

    func testArquivoGoogleAbreNoNavegadorDoSistema() {
        let url = "https://drive.google.com/open?id=arquivo-sintetico"
        XCTAssertEqual(decidir(url, .clique), .abrirNoNavegador)
        XCTAssertEqual(decidir(url, .janelaNova), .abrirNoNavegador)
        XCTAssertEqual(decidir(url, .outra), .recusar)
    }

    /// Carregar por cima da janela levaria o que está escrito nela.
    func testPedidoDeJanelaNovaNaoTrocaODocumento() {
        XCTAssertEqual(decidir("pacote://app/aceite", .janelaNova), .recusar)
        XCTAssertEqual(decidir("pacote://app/", .janelaNova), .recusar)
    }

    func testNaoHaVoltaAUmDocumento() {
        XCTAssertEqual(decidir("pacote://app/", .historico), .recusar)
        XCTAssertEqual(decidir("pacote://app/tarefas", .historico), .recusar)
        XCTAssertEqual(decidir("https://exemplo.invalid/", .historico), .recusar)
    }

    func testAJanelaNaoSaiDoPacoteSozinha() {
        XCTAssertEqual(decidir("https://exemplo.invalid/", .outra), .recusar)
        XCTAssertEqual(decidir("https://exemplo.invalid/", .clique, principal: false), .recusar)
    }

    func testRecusaOQueNaoEPacoteNemWeb() {
        for url in [
            "pacote://outro/", "pacote://app:81/", "pacote://eu@app/", "https://eu:senha@exemplo.invalid/",
            "file:///etc/hosts", "data:text/html,oi", "javascript:alert(1)", "about:blank",
            "organizacao-pessoal://entrar", "blob:pacote://app/x",
        ] {
            XCTAssertEqual(decidir(url), .recusar, url)
        }
        XCTAssertEqual(decidir("pacote://app/", principal: false), .recusar)
    }

    func testAPonteSoOuveOQuadroPrincipalDoPacote() {
        XCTAssertTrue(Origem.aceita(esquema: "pacote", host: "app", porta: 0, quadroPrincipal: true))
        XCTAssertFalse(Origem.aceita(esquema: "pacote", host: "app", porta: 0, quadroPrincipal: false))
        XCTAssertFalse(Origem.aceita(esquema: "https", host: "app", porta: 0, quadroPrincipal: true))
        XCTAssertFalse(Origem.aceita(esquema: "pacote", host: "outro", porta: 0, quadroPrincipal: true))
        XCTAssertFalse(Origem.aceita(esquema: "pacote", host: "app", porta: 81, quadroPrincipal: true))
        XCTAssertFalse(Origem.aceita(esquema: "", host: "", porta: 0, quadroPrincipal: true))
    }
}
