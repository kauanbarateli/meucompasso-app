import Foundation
@testable import ResumoWidget
import XCTest

final class ResumoWidgetTests: XCTestCase {
    private var pasta: URL!
    override func setUpWithError() throws {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: pasta) }

    private func resumo(_ titular: String = "a") -> ResumoWidget {
        .init(titular: titular, atualizado: Date(timeIntervalSince1970: 1_000),
              validoAte: Date(timeIntervalSince1970: 200_000), abertas: 2, concluidas: 1,
              tarefas: [.init(id: "01990000-0000-7000-8000-000000000001", titulo: "Exemplo")], proximo: nil)
    }

    func testPadraoGuardaSomenteContagens() throws {
        let arquivo = ArquivoDoWidget(pasta: pasta)
        try arquivo.publicar(resumo(), mostrarTitulos: false)
        let lido = try XCTUnwrap(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000)))
        XCTAssertEqual(lido.abertas, 2)
        XCTAssertTrue(lido.tarefas.isEmpty)
        let texto = try String(contentsOf: pasta.appendingPathComponent("resumo.json"), encoding: .utf8)
        XCTAssertFalse(texto.contains("Exemplo"))
    }

    func testTrocaESaidaInvalidamTitularAntesDaProximaPublicacao() throws {
        let arquivo = ArquivoDoWidget(pasta: pasta)
        try arquivo.publicar(resumo(), mostrarTitulos: true)
        try arquivo.limpar()
        XCTAssertNil(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000)))
        try arquivo.publicar(resumo("b"), mostrarTitulos: true)
        XCTAssertEqual(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000))?.titular, "b")
    }

    func testVersaoDesconhecidaOutraContaEValidadeVencidaFicamVazias() throws {
        let arquivo = ArquivoDoWidget(pasta: pasta)
        try arquivo.publicar(resumo(), mostrarTitulos: true)
        XCTAssertNil(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000), titular: "b"))
        XCTAssertNil(arquivo.ler(agora: Date(timeIntervalSince1970: 200_000)))
        let url = pasta.appendingPathComponent("resumo.json")
        var objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        var conteudo = try XCTUnwrap(objeto["resumo"] as? [String: Any])
        conteudo["version"] = 42
        objeto["resumo"] = conteudo
        try JSONSerialization.data(withJSONObject: objeto).write(to: url, options: .atomic)
        XCTAssertNil(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000)))
    }

    func testComAppFechadoUmDiaConservaAHoraDaCopia() throws {
        let arquivo = ArquivoDoWidget(pasta: pasta)
        try arquivo.publicar(resumo(), mostrarTitulos: true)
        let lido = try XCTUnwrap(arquivo.ler(agora: Date(timeIntervalSince1970: 1_000 + 86_400)))
        XCTAssertEqual(lido.atualizado, Date(timeIntervalSince1970: 1_000))
        XCTAssertEqual(lido.tarefas.first?.id, "01990000-0000-7000-8000-000000000001")
    }

    func testFormatoDoProximoEIgualAoDaBarra() throws {
        let arquivo = ArquivoDoWidget(pasta: pasta)
        let valores: [(ResumoWidget.Compromisso?, Bool)] = [
            (nil, false), (nil, true), (.init(horario: "15:00", titulo: "Próprio", copiado: "15/03 10:00"), false),
        ]
        for (proximo, semInternet) in valores {
            let valor = ResumoWidget(titular: "a", atualizado: Date(timeIntervalSince1970: 1_000),
                validoAte: Date(timeIntervalSince1970: 200_000), abertas: 1, concluidas: 0,
                tarefas: [], proximo: proximo, semInternet: semInternet)
            try arquivo.publicar(valor, mostrarTitulos: true)
            let lido = try XCTUnwrap(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000)))
            XCTAssertEqual(lido.proximo, proximo)
            XCTAssertEqual(lido.semInternet, semInternet)
            let corpo = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: pasta.appendingPathComponent("resumo.json"))) as? [String: Any])
            let campos = try XCTUnwrap(corpo["resumo"] as? [String: Any])
            if semInternet { XCTAssertEqual(campos["next"] as? String, "sem_internet") }
            else if proximo == nil { XCTAssertTrue(campos["next"] is NSNull) }
            else { XCTAssertEqual((campos["next"] as? [String: Any])?["copied"] as? String, "15/03 10:00") }
        }
    }

    func testLinkSoAbreTarefaDaContaAtiva() throws {
        let id = "01990000-0000-7000-8000-000000000001"
        let url = try XCTUnwrap(EnderecoDeTarefaDoWidget.criar(id, esquema: "app-teste"))
        XCTAssertEqual(EnderecoDeTarefaDoWidget.ler(url, esquema: "app-teste"), id)
        XCTAssertNil(EnderecoDeTarefaDoWidget.ler(url, esquema: "outra"))
        let arquivo = ArquivoDoWidget(pasta: pasta)
        try arquivo.publicar(resumo(), mostrarTitulos: true)
        XCTAssertTrue(arquivo.permiteAbrir(id, titular: "a", agora: Date(timeIntervalSince1970: 2_000)))
        XCTAssertFalse(arquivo.permiteAbrir(id, titular: "b", agora: Date(timeIntervalSince1970: 2_000)))
        try arquivo.limpar()
        XCTAssertFalse(arquivo.permiteAbrir(id, titular: "a", agora: Date(timeIntervalSince1970: 2_000)))
    }

    func testCliquePendenteNaoAtravessaTrocaOuBloqueio() {
        var inicio = PedidoDeAberturaDoWidget(tarefa: "id", titular: "a", aguardaPrimeiraConta: true)
        XCTAssertTrue(inicio.manterAposBloqueio(conta: "a"))
        XCTAssertFalse(inicio.manterAposBloqueio(conta: "a"), "um bloqueio posterior descarta o clique")
        var troca = PedidoDeAberturaDoWidget(tarefa: "id", titular: "a", aguardaPrimeiraConta: true)
        XCTAssertFalse(troca.manterAposBloqueio(conta: "b"))
        var saida = PedidoDeAberturaDoWidget(tarefa: "id", titular: "a", aguardaPrimeiraConta: false)
        XCTAssertFalse(saida.manterAposBloqueio(conta: nil))
    }

    func testSemPastaConfiguradaNaoEscreveNemOfereceResumo() throws {
        let arquivo = ArquivoDoWidget(pasta: nil)
        try arquivo.publicar(resumo(), mostrarTitulos: true)
        XCTAssertNil(arquivo.ler(agora: Date(timeIntervalSince1970: 2_000)))
    }
}
