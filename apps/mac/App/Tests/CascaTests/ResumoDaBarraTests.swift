import Acesso
@testable import Casca
import DadosLocais
import Foundation
import ShellKit
import ResumoWidget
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

    func testWidgetApagaAoTrocarESuspenderOuTrancar() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let nome = "widget-teste-\(UUID().uuidString)"
        let preferencias = try XCTUnwrap(UserDefaults(suiteName: nome))
        defer { preferencias.removePersistentDomain(forName: nome) }
        var recargas = 0
        let widget = WidgetNoMac(pastaDeTeste: pasta, preferencias: preferencias) { recargas += 1 }
        casca.widget = widget
        let arquivo = ArquivoDoWidget(pasta: pasta)
        let agora = Date()
        func publicar() throws {
            try widget.publicar(resumo(), ate: agora.addingTimeInterval(3_600), atualizado: agora.addingTimeInterval(-1))
            XCTAssertNotNil(arquivo.ler(agora: agora, titular: "conta-a"))
        }
        try publicar()
        casca.conta = "conta-b"
        XCTAssertNil(arquivo.ler(agora: agora))
        casca.conta = "conta-a"
        for codigo in ["sem_contato", "conta_suspensa", "conta_excluida"] {
            try publicar()
            await casca.observarRecusa(.falha(codigo: codigo, mensagem: "Sintético"))
            XCTAssertNil(arquivo.ler(agora: agora), codigo)
        }
        try publicar()
        casca.terminandoSaida = true
        XCTAssertNil(arquivo.ler(agora: agora))
        XCTAssertGreaterThan(recargas, 0)
    }

    func testCliqueNaoNavegaDepoisDaTrocaDeConta() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let nome = "widget-teste-\(UUID().uuidString)"
        let preferencias = try XCTUnwrap(UserDefaults(suiteName: nome))
        defer { preferencias.removePersistentDomain(forName: nome) }
        let widget = WidgetNoMac(pastaDeTeste: pasta, preferencias: preferencias) {}
        try widget.escolherTitulos(true)
        casca.widget = widget
        let id = "01990000-0000-7000-8000-000000000001"
        let valor = ResumoDaBarra(titular: "conta-a", abertas: 1, concluidas: 0, proximo: nil,
                                  tarefas: [.init(id: id, titulo: "Sintético")])
        let agora = Date()
        try widget.publicar(valor, ate: agora.addingTimeInterval(3_600), atualizado: agora.addingTimeInterval(-1))
        XCTAssertTrue(casca.tarefaDoWidgetAutorizada(id, titular: "conta-a"))
        let geracaoAnterior = casca.geracaoDoResumo
        casca.conta = "conta-b"
        XCTAssertFalse(casca.tarefaDoWidgetAutorizada(id, titular: "conta-a"))
        casca.conta = "conta-a"
        casca.resumoBloqueado = false
        try widget.publicar(valor, ate: agora.addingTimeInterval(3_600), atualizado: agora.addingTimeInterval(-1))
        XCTAssertTrue(casca.tarefaDoWidgetAutorizada(id, titular: "conta-a"))
        XCTAssertFalse(casca.tarefaDoWidgetAutorizada(id, titular: "conta-a", geracao: geracaoAnterior))
    }

    func testResumoDeOutraContaERecusadoSemMudarOAtual() {
        XCTAssertTrue(casca.receberResumoDaBarra(resumo()))
        let antes = casca.resumoDaBarra
        XCTAssertFalse(casca.receberResumoDaBarra(resumo("conta-b")))
        XCTAssertEqual(casca.resumoDaBarra, antes)
        XCTAssertNil(antes?.proximo?.titulo)
    }
}
