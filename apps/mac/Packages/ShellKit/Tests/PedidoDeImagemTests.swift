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
}
