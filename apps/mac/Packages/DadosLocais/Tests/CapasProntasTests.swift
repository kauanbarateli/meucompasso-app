@testable import DadosLocais
import Foundation
import XCTest

final class CapasProntasTests: XCTestCase {
    func testSincronizaCenaEProjetoNaMesmaPagina() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let id = "01990000-0000-7000-8000-000000000005"
        let projeto = "01990000-0000-7000-8000-000000000042"
        let consulta = try XCTUnwrap(RespostaDoContrato.consultas["capaDoPainel"])
        for cena in ["farol", "dunas", "aurora", "trem", "garca", "baloes", "casario", "baleia"] {
            let topo: [String: Any] = ["choice": "gravura_1", "scene": cena, "photo_id": NSNull(), "focus_x": 5000, "focus_y": 5000]
            let pasta: [String: Any] = ["name": "Oficina", "archived": false, "cover_scene": cena, "created_at": "2026-03-16T14:00:00.000Z"]
            let pagina: [String: Any] = [
                "contract": "sync/v1", "request_id": pedido.request_id, "status": "ok",
                "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true,
                "cursor": "ponto", "has_more": false, "changes": [
                    ["type": "capaDoPainel", "entity_id": id, "version": 3, "operation": "upsert", "fields": topo],
                    ["type": "projeto", "entity_id": projeto, "version": 1, "operation": "upsert", "fields": pasta],
                ],
            ]
            let dados = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(try JSONSerialization.data(withJSONObject: pagina), pedido: pedido))
            let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
            let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
            XCTAssertEqual(mudancas.count, 2)
            let primeira = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
            let ultima = try XCTUnwrap(mudancas.last?["fields"] as? [String: Any])
            XCTAssertEqual(primeira["choice"] as? String, "gravura_1")
            XCTAssertEqual(ultima["name"] as? String, "Oficina")
            XCTAssertEqual(ultima["cover_scene"] as? String, nil)
            let resposta: [String: Any] = [
                "id": id, "version": 3, "choice": "gravura_1", "scene": cena,
                "cover": ["image_id": NSNull(), "focus_x": 5000, "focus_y": 5000],
            ]
            let lida = try XCTUnwrap(consulta.ler(resposta) as? [String: Any])
            XCTAssertEqual(lida["choice"] as? String, "gravura_1")
            XCTAssertEqual(lida["scene"] as? String, nil)
        }
    }
}
