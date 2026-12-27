import CryptoKit
import Foundation
import XCTest

@testable import DadosLocais

final class AreasEmCopiaTests: XCTestCase {
    func testGuardaSoAsDesativadasNaCopiaDoTitularECifradas() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        let banco = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
        let copia = AreasEmCopia(banco: banco)
        XCTAssertEqual(try copia.ler(), [])

        try copia.guardar(respostaDoServico: Data(#"""
        {"modulos":[{"modulo":"notas","desativado":true},{"modulo":"habitos","desativado":false}]}
        """#.utf8))
        XCTAssertEqual(try copia.ler(), ["notas"])
        XCTAssertNil(try Data(contentsOf: arquivo).range(of: Data("desativadas".utf8)))

        // Resposta em outro formato não apaga o que se sabia.
        XCTAssertThrowsError(try copia.guardar(respostaDoServico: Data("{}".utf8)))
        XCTAssertEqual(try copia.ler(), ["notas"])

        try copia.guardar(respostaDoServico: Data(#"{"modulos":[]}"#.utf8))
        XCTAssertEqual(try copia.ler(), [])
    }
}
