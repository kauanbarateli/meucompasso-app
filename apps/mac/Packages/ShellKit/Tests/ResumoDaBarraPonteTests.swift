import Foundation
import ShellKit
import XCTest

final class ResumoDaBarraPonteTests: XCTestCase {
    func testRecebeResumoProntoSemCalcular() throws {
        let pedido: [String: Any] = [
            "contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
            "open": 2, "completed": 1, "next": ["start": "15:00", "title": NSNull()],
        ]
        XCTAssertEqual(try Ponte.ler(pedido).get(), .resumoDaBarra(.init(
            titular: "conta-a", abertas: 2, concluidas: 1,
            proximo: .init(inicio: "15:00", titulo: nil))))
    }

    func testRecusaBooleanoContagemNegativaEDadosExtras() {
        let base: [String: Any] = [
            "contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
            "open": 2, "completed": 1, "next": NSNull(),
        ]
        for alteracao in [["open": true] as [String: Any], ["completed": -1], ["email": "sintetico"]] {
            let pedido = base.merging(alteracao) { _, novo in novo }
            guard case .failure(.campoInvalido) = Ponte.ler(pedido) else {
                return XCTFail("O pedido inválido passou.")
            }
        }
    }
}
