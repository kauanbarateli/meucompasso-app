@testable import DadosLocais
import Foundation
import XCTest

/// O que a cópia guarda e responde para os alertas do Mac.
final class AlertasNaCopiaTests: XCTestCase {
    private var pasta: URL!
    private var itens: [String: Data] = [:]

    override func setUp() {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        itens = [:]
    }

    override func tearDown() { try? FileManager.default.removeItem(at: pasta) }

    private func conta(_ titular: String) throws -> CopiaPorTitular {
        try CopiaPorTitular(
            pasta: pasta, titular: titular,
            chaves: ChavesDaCopia(
                ler: { self.itens[$0] }, abrir: { self.itens[$0] }, guardar: { self.itens[$1] = $0 },
                apagar: { self.itens[$0] = nil }, nomes: { Array(self.itens.keys) }))
    }

    private func publicada(_ copia: CopiaPorTitular) throws -> GeracaoDaCopia {
        let geracao = try copia.preparar()
        _ = try ArmazemDoMotor(geracao: geracao)
        try copia.publicarMotor(geracao, horaConferida: "2026-12-27T08:00:00.000Z")
        return try XCTUnwrap(try copia.abrir())
    }

    func testARelacaoEGuardadaCifradaPresaAContaESaiComACopia() throws {
        let (a, b) = (try conta("conta-a"), try conta("conta-b"))
        _ = try publicada(a)
        _ = try publicada(b)
        let relacao = Data(#"{"proximos":[{"titulo":"Título sintético"}]}"#.utf8)
        try a.guardarPrevistos(relacao)
        XCTAssertEqual(a.previstos(), relacao)
        XCTAssertNil(b.previstos())

        let arquivos = try FileManager.default.subpathsOfDirectory(atPath: pasta.path)
        let guardada = try XCTUnwrap(arquivos.first { $0.hasSuffix("alertas-previstos") })
        let bruto = try Data(contentsOf: pasta.appendingPathComponent(guardada))
        XCTAssertNil(bruto.range(of: Data("Título sintético".utf8)))
        // Levada para a pasta de B, não abre.
        let deB = try XCTUnwrap(arquivos.first { !$0.contains("/") && !guardada.hasPrefix($0) })
        try bruto.write(to: pasta.appendingPathComponent(deB).appendingPathComponent("alertas-previstos"))
        XCTAssertNil(b.previstos())

        try a.excluirConfirmada()
        XCTAssertNil(a.previstos())
        let depois = try FileManager.default.subpathsOfDirectory(atPath: pasta.path)
        XCTAssertFalse(depois.contains(guardada))
    }

    func testDizQueTarefasNaoTemMaisOQueAvisar() throws {
        let geracao = try publicada(try conta("conta-a"))
        let motor = try ArmazemDoMotor(geracao: geracao)
        let ids = (1...8).map { "01990000-0000-7000-8000-00000000004\($0)" }
        let (aberta, feita, concluidaAqui, excluidaAqui, reabertaAqui) = (ids[0], ids[1], ids[2], ids[3], ids[4])
        let (iniciadaAqui, movidaFeita, movidaAberta) = (ids[5], ids[6], ids[7])
        func registro(_ id: String, _ status: String) -> [String: Any] {
            ["tipo": "gravar", "id": "copia." + id,
             "valor": ["type": "tarefa", "entity_id": id, "version": 1, "fields": ["status": status]]]
        }
        func fila(_ numero: Int, _ comando: String, _ id: String, estado: String = "pendente") -> [String: Any] {
            ["tipo": "gravar", "id": "fila.01990000-0000-7000-8000-00000000005\(numero)",
             "valor": ["ordem": numero,
                       "pendencia": ["estado": estado, "comando": ["command": comando, "entity_id": id]]]]
        }
        func movimento(_ numero: Int, _ id: String, _ origem: String, _ destino: String) -> [String: Any] {
            ["tipo": "gravar", "id": "fila.01990000-0000-7000-8000-00000000005\(numero)",
             "valor": ["ordem": numero, "pendencia": ["estado": "pendente", "comando": [
                "command": "moverTarefa", "entity_id": id,
                "changes": ["board_move": ["next": ["source_column": origem, "column": destino]]],
             ]]]]
        }
        let pagina = try XCTUnwrap(JSONSerialization.jsonObject(
            with: motor.ler(geracao: geracao, depois: nil, revisao: nil, fuso: "America/Sao_Paulo"))
            as? [String: Any])
        let mudancas = [
            registro(aberta, "open"), registro(feita, "done"), registro(concluidaAqui, "open"),
            registro(excluidaAqui, "open"), registro(reabertaAqui, "done"),
            registro(iniciadaAqui, "paused"), registro(movidaFeita, "open"), registro(movidaAberta, "done"),
            fila(1, "concluirTarefa", concluidaAqui), fila(2, "excluirTarefa", excluidaAqui),
            fila(3, "reabrirTarefa", reabertaAqui), fila(4, "excluirTarefa", aberta, estado: "rascunho"),
            fila(5, "iniciarTarefa", iniciadaAqui), movimento(6, movidaFeita, "open", "done"),
            movimento(7, movidaAberta, "done", "open"),
        ]
        _ = try motor.aplicar(
            JSONSerialization.data(withJSONObject: mudancas), revisao: try XCTUnwrap(pagina["revisao"] as? String))

        let tarefas = try motor.tarefasNoMac()
        XCTAssertEqual(tarefas.presentes, Set(ids))
        XCTAssertEqual(tarefas.inativas, [feita, concluidaAqui, excluidaAqui, movidaFeita])
    }
}
