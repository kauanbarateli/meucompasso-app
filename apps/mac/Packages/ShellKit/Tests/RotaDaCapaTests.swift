import Foundation
import ShellKit
import XCTest

/// A rota local da capa só entende o número dela: nunca um endereço livre.
final class RotaDaCapaTests: XCTestCase {
    private func numero(_ texto: String) -> Int? { URL(string: texto).flatMap(RotaDaCapa.numero) }

    func testSoONumeroDeUmaCapaPassa() {
        XCTAssertEqual(numero("pacote://app/api/v1/capas/1"), 1)
        XCTAssertEqual(numero("pacote://app/api/v1/capas/240727"), 240_727)
        XCTAssertEqual(numero("pacote://app/api/v1/capas/2147483647"), 2_147_483_647)
    }

    func testIdentificadorInvalidoEEnderecoLivreNaoPassam() {
        for texto in [
            "pacote://app/api/v1/capas/", "pacote://app/api/v1/capas/0", "pacote://app/api/v1/capas/07",
            "pacote://app/api/v1/capas/-1", "pacote://app/api/v1/capas/abc", "pacote://app/api/v1/capas/7a",
            "pacote://app/api/v1/capas/2147483648", "pacote://app/api/v1/capas/99999999999999999999",
            "pacote://app/api/v1/capas/7/", "pacote://app/api/v1/capas/7/outra",
            "pacote://app/api/v1/capas/%37", "pacote://app/api/v1/capas/7%2F..",
            "pacote://app/api/v1/capas/7?u=https://exemplo.invalid/x", "pacote://app/api/v1/capas/7#x",
            "pacote://app/api/v1/capas/https://exemplo.invalid/x", "pacote://app//api/v1/capas/7",
            "pacote://app/api/v2/capas/7", "pacote://app/capas/7",
            "pacote://outro/api/v1/capas/7", "pacote://app:80/api/v1/capas/7",
            "pacote://a@app/api/v1/capas/7", "https://app/api/v1/capas/7",
        ] {
            XCTAssertNil(numero(texto), texto)
        }
    }
}
