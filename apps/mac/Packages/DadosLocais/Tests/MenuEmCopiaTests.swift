import CryptoKit
import Foundation
import XCTest

@testable import DadosLocais

final class MenuEmCopiaTests: XCTestCase {
    func testGuardaODesenhoDoMenuCifradoESoComCodigoConhecido() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        let banco = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
        let copia = MenuEmCopia(banco: banco)
        XCTAssertNil(try copia.ler())

        try copia.guardar(Data(#"""
        {"format":"veleiro","menu_shortcuts":["agenda","painel"],"collapsed_groups":["pessoal"],"summaries":false}
        """#.utf8))
        let guardado = try XCTUnwrap(copia.ler())
        let lido = try JSONDecoder().decode(PreferenciaDoMenuEmCopia.self, from: guardado)
        XCTAssertEqual(lido.format, "veleiro")
        XCTAssertEqual(lido.menu_shortcuts, ["agenda", "painel"])
        XCTAssertEqual(lido.collapsed_groups, ["pessoal"])
        XCTAssertFalse(lido.summaries)
        XCTAssertNil(try Data(contentsOf: arquivo).range(of: Data("veleiro".utf8)))

        // Um código de fora não apaga o que se sabia.
        XCTAssertThrowsError(try copia.guardar(Data(#"""
        {"format":"gaveta","menu_shortcuts":[],"collapsed_groups":[],"summaries":true}
        """#.utf8)))
        XCTAssertEqual(try copia.ler(), guardado)

        // O que foi cifrado para uma conta não abre para outra, nem no mesmo arquivo.
        let outra = try BancoLocal(arquivo: arquivo, titular: "conta-b", chave: chave, tabela: .copia)
        XCTAssertThrowsError(try MenuEmCopia(banco: outra).ler())
    }
}
