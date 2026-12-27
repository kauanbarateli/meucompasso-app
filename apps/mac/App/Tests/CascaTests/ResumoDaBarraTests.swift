import Acesso
@testable import Casca
import DadosLocais
import Foundation
import ShellKit
import XCTest

@MainActor
final class ResumoDaBarraTests: XCTestCase {
    private var casca: Casca!

    override func setUp() async throws {
        casca = Casca(pacote: Pacote(raiz: FileManager.default.temporaryDirectory),
                      servico: ServicoFalso(), entrada: EntradaFalsa(),
                      dados: .nonPersistent(), abrirExterno: { _ in })
        casca.conta = "conta-a"
        casca.resumoBloqueado = false
    }

    private func resumo(_ titular: String = "conta-a") -> ResumoDaBarra {
        ResumoDaBarra(titular: titular, abertas: 2, concluidas: 1,
                      proximo: .init(inicio: "15:00", titulo: "Título sintético"))
    }

    func testSairApagaAntesDeContinuar() {
        XCTAssertTrue(casca.receberResumoDaBarra(resumo()))
        casca.terminandoSaida = true
        XCTAssertNil(casca.resumoDaBarra)
        XCTAssertFalse(casca.receberResumoDaBarra(resumo()))
    }

    func testTrocarContaApagaAntesDeMostrarAOutra() {
        XCTAssertTrue(casca.receberResumoDaBarra(resumo()))
        casca.conta = "conta-b"
        XCTAssertNil(casca.resumoDaBarra)
        XCTAssertFalse(casca.receberResumoDaBarra(resumo()))
    }

    func testTravarCopiaApagaERecusaLeituraAtrasada() async {
        XCTAssertTrue(casca.receberResumoDaBarra(resumo()))
        await casca.observarRecusa(.falha(codigo: "sem_contato", mensagem: "Sem contato"))
        XCTAssertNil(casca.resumoDaBarra)
        XCTAssertFalse(casca.receberResumoDaBarra(resumo()))
    }

    func testCapturaSemContaTrancadaOuSaindoLevaAEntrada() {
        var entradas = 0
        casca.abrirEntradaDaCaptura = { entradas += 1 }
        let janela = JanelaDeCaptura(casca: casca)
        casca.conta = nil
        janela.abrir()
        casca.conta = "conta-a"
        janela.abrir()
        casca.resumoBloqueado = false
        casca.terminandoSaida = true
        janela.abrir()
        XCTAssertEqual(entradas, 3)
    }

    func testBloqueioDaContaDescartaTextoEmMemoriaAntesDeTrocar() {
        let janela = JanelaDeCaptura(casca: casca)
        casca.aoBloquearCaptura = { janela.bloquear() }
        janela.texto.string = "Ideia sintética"
        casca.conta = "conta-b"
        XCTAssertEqual(janela.texto.string, "")
    }

    func testResumoDeOutraContaERecusadoSemMudarOAtual() {
        XCTAssertTrue(casca.receberResumoDaBarra(resumo()))
        let antes = casca.resumoDaBarra
        XCTAssertFalse(casca.receberResumoDaBarra(resumo("conta-b")))
        XCTAssertEqual(casca.resumoDaBarra, antes)
        XCTAssertNil(antes?.proximo?.titulo)
    }
}
