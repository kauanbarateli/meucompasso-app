import DadosLocais
import Foundation
import XCTest

final class ArmazemDoMotorTests: XCTestCase {
    func testReabreTransacaoInteiraERecusaRevisaoAntiga() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var chaves: [String: Data] = [:]
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: "conta-sintetica",
            chaves: ChavesDaCopia(
                ler: { chaves[$0] }, abrir: { chaves[$0] }, guardar: { chaves[$1] = $0 },
                apagar: { chaves[$0] = nil }, nomes: { Array(chaves.keys) }))
        let geracao = try copia.preparar()
        let nativo = try ArmazemDoMotor(geracao: geracao)
        let primeira = try abrir(nativo, geracao: geracao)
        let revisao = try XCTUnwrap(primeira["revisao"] as? String)
        let tarefa = "01990000-0000-7000-8000-000000000011"
        let operacao = "01990000-0000-7000-8000-000000000012"
        let titulo = "Tarefa sintética no armazém do motor"
        let registro: [String: Any] = [
            "tipo": "gravar", "id": "copia." + tarefa,
            "valor": ["type": "tarefa", "entity_id": tarefa, "version": 1, "fields": ["title": titulo]],
        ]
        let fila: [String: Any] = [
            "tipo": "gravar", "id": "fila." + operacao,
            "valor": ["ordem": 1, "pendencia": ["comando": ["operation_id": operacao]]],
        ]
        let incompleta = try JSONSerialization.data(withJSONObject: [registro, ["tipo": "falha_injetada"]])
        XCTAssertThrowsError(try nativo.aplicar(incompleta, revisao: revisao))
        XCTAssertEqual(try chavesDaPagina(abrir(nativo, geracao: geracao)), ["marcos"])

        let juntas = try JSONSerialization.data(withJSONObject: [registro, fila])
        _ = try nativo.aplicar(juntas, revisao: revisao)
        XCTAssertThrowsError(try nativo.aplicar(juntas, revisao: revisao))
        let reaberto = try ArmazemDoMotor(geracao: geracao)
        XCTAssertEqual(try chavesDaPagina(abrir(reaberto, geracao: geracao)), ["copia." + tarefa, "fila." + operacao, "marcos"])
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)

        let arquivo = try XCTUnwrap(
            try FileManager.default.subpathsOfDirectory(atPath: pasta.path)
                .first { $0.hasSuffix("/motor.sqlite") })
        let bruto = try Data(contentsOf: pasta.appendingPathComponent(arquivo))
        XCTAssertNil(bruto.range(of: Data(titulo.utf8)))
    }

    private func abrir(_ armazem: ArmazemDoMotor, geracao: GeracaoDaCopia) throws -> [String: Any] {
        try XCTUnwrap(
            try JSONSerialization.jsonObject(
                with: armazem.ler(geracao: geracao, depois: nil, revisao: nil, fuso: "America/Sao_Paulo"))
                as? [String: Any])
    }

    private func chavesDaPagina(_ pagina: [String: Any]) throws -> [String] {
        try XCTUnwrap(pagina["linhas"] as? [[String: Any]]).compactMap { $0["id"] as? String }
    }
}
