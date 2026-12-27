@testable import DadosLocais
import Foundation
import XCTest

final class PosicaoNaCopiaTests: XCTestCase {
    func testRecebimentoPreservaPosicaoNaCodificacaoParaOMotor() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[{"type":"tarefa",
             "entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert",
             "fields":{"title":"Tarefa","description":"","due_on":null,"due_time":null,
             "status":"open","completed_at":null,"position":"40000000000000000000000000000000"}}]}
            """
        guard case .pagina(let pagina) = LeitorDaCopia.interpretar(Data(json.utf8), pedido: pedido) else {
            return XCTFail("A página com posição foi recusada")
        }
        let campos = try XCTUnwrap(pagina.changes.first?.fields)
        let codificado = try XCTUnwrap(
            JSONSerialization.jsonObject(with: JSONEncoder().encode(campos)) as? [String: Any])
        XCTAssertEqual(codificado["position"] as? String, "40000000000000000000000000000000")
    }

    func testPaginaAceitaTiposDiferentesComMesmoIdentificador() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let tarefa = #"{"type":"tarefa","entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert","fields":{"title":"Tarefa","description":"","due_on":null,"due_time":null,"status":"open","completed_at":null,"position":"40000000000000000000000000000000"}}"#
        let habito = #"{"type":"habito","entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert","fields":{"name":"Hábito","icon":"book","started_on":"2026-03-02"}}"#
        let pagina = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[\(tarefa),\(habito)]}
            """
        XCTAssertNotNil(LeitorDaCopia.codificarParaMotor(Data(pagina.utf8), pedido: pedido))
        let duplicada = pagina.replacingOccurrences(of: habito, with: tarefa)
        XCTAssertNil(LeitorDaCopia.codificarParaMotor(Data(duplicada.utf8), pedido: pedido))
    }

}
