import Foundation
import XCTest
@testable import ShellKit

final class PedidoDeImagemTests: XCTestCase {
    func testApenasCoordenadasNumericasEDestinoAutorizado() {
        let id = "11111111-1111-4111-8111-111111111111"
        let base: [String: Any] = ["contract": Ponte.contrato, "type": "recortarImagem",
            "selection_id": id, "x": 0.1, "y": 0.2, "width": 0.3, "height": 0.4, "purpose": "foto_perfil"]
        guard case .success = Ponte.ler(base) else { return XCTFail("recorte válido recusado") }
        var comBytes = base
        comBytes["bytes"] = "imagem"
        XCTAssertEqual(Ponte.ler(comBytes), .failure(.campoInvalido))
        var comFinalidade = base
        comFinalidade["purpose"] = "drive_pdf"
        XCTAssertEqual(Ponte.ler(comFinalidade), .failure(.campoInvalido))
        var fora = base
        fora["x"] = 0.9
        XCTAssertEqual(Ponte.ler(fora), .failure(.campoInvalido))
        var booleano = base
        booleano["width"] = true
        XCTAssertEqual(Ponte.ler(booleano), .failure(.campoInvalido))
    }
    func testSoACapaDeProjetoLevaOProjetoEInteiro() {
        let id = "11111111-1111-4111-8111-111111111111"
        let projeto: [String: Any] = ["id": id, "version": 2, "cover_id": NSNull(), "pending_cover_id": id]
        var pedido: [String: Any] = ["contract": Ponte.contrato, "type": "recortarImagem",
            "selection_id": id, "x": 0, "y": 0, "width": 1, "height": 0.5, "purpose": "capa_projeto"]
        XCTAssertEqual(Ponte.ler(pedido), .failure(.campoInvalido))
        pedido["project"] = projeto
        guard case .success = Ponte.ler(pedido) else { return XCTFail("capa de projeto recusada") }
        pedido["project"] = projeto.filter { $0.key != "version" }
        XCTAssertEqual(Ponte.ler(pedido), .failure(.campoInvalido))
        pedido["project"] = projeto
        pedido["purpose"] = "capa_painel"
        XCTAssertEqual(Ponte.ler(pedido), .failure(.campoInvalido))
    }

    func testLeituraDeImagemAceitaSomenteIdentificador() {
        let pedido: [String: Any] = ["contract": Ponte.contrato, "type": "lerImagem",
            "object_id": "11111111-1111-4111-8111-111111111111"]
        guard case .success = Ponte.ler(pedido) else { return XCTFail("leitura recusada") }
        var comEndereco = pedido
        comEndereco["url"] = "https://exemplo.invalid"
        XCTAssertEqual(Ponte.ler(comEndereco), .failure(.campoInvalido))
    }

    func testCapaNativaRecusaBytesDaPagina() {
        let pedido: [String: Any] = ["contract": Ponte.contrato, "type": "copia", "action": "capaGuardar",
            "image_id": "11111111-1111-4111-8111-111111111111", "transfer_id": "22222222-2222-4222-8222-222222222222",
            "version": 1, "focus_x": 5000, "focus_y": 5000]
        guard case .success = Ponte.ler(pedido) else { return XCTFail("capa recusada") }
        var comBytes = pedido
        comBytes["bytes"] = "YWJj"
        XCTAssertEqual(Ponte.ler(comBytes), .failure(.campoInvalido))
    }
}
