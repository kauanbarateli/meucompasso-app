import CryptoKit
import Foundation
import XCTest

@testable import DadosLocais

final class CapaEmCopiaTests: XCTestCase {
    func testGuardaApenasNaCopiaDoTitularEApagaAoSair() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        let banco = try BancoLocal(arquivo: arquivo, titular: "conta-a", chave: chave, tabela: .copia)
        let copia = CapaEmCopia(banco: banco)
        let imagem = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==")!
        let capa = CapaEmCopia.Registro(id: UUID(), versao: 2, focoX: 2500, focoY: 7500,
                                       tipo: "image/png", miniatura: imagem)
        try copia.guardar(capa)
        XCTAssertEqual(try copia.ler(), capa)
        let bytes = try Data(contentsOf: arquivo)
        XCTAssertNil(bytes.range(of: imagem))
        let outra = try BancoLocal(arquivo: arquivo, titular: "conta-b", chave: chave, tabela: .copia)
        XCTAssertThrowsError(try CapaEmCopia(banco: outra).ler())
        try copia.apagar()
        XCTAssertNil(try copia.ler())
    }

    func testReleituraAtualizaFocoEApagaMiniaturaDeCapaSubstituida() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let banco = try BancoLocal(arquivo: pasta.appendingPathComponent("copia.sqlite"), titular: "conta-a",
                                   chave: SymmetricKey(size: .bits256), tabela: .copia)
        let copia = CapaEmCopia(banco: banco)
        let id = UUID()
        let imagem = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==")!
        try copia.guardar(.init(id: id, versao: 1, focoX: 5000, focoY: 5000, tipo: "image/png", miniatura: imagem))
        try copia.reconciliar(id: id, versao: 2, focoX: 1000, focoY: 9000)
        XCTAssertEqual(try copia.ler()?.focoX, 1000)
        XCTAssertEqual(try copia.ler()?.versao, 2)
        try copia.reconciliar(id: UUID(), versao: 3, focoX: 5000, focoY: 5000)
        XCTAssertNil(try copia.ler(), "a miniatura anterior não pode representar outra imagem")
        try copia.guardar(.init(id: id, versao: 4, focoX: 5000, focoY: 5000, tipo: "image/png", miniatura: imagem))
        try copia.reconciliar(id: nil, versao: 5, focoX: 5000, focoY: 5000)
        XCTAssertNil(try copia.ler(), "restaurar a paisagem remove a miniatura")
    }

    func testRecusaFocoTipoEImagemForaDosLimites() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let banco = try BancoLocal(arquivo: pasta.appendingPathComponent("copia.sqlite"), titular: "conta-a",
                                   chave: SymmetricKey(size: .bits256), tabela: .copia)
        let copia = CapaEmCopia(banco: banco)
        for capa in [
            CapaEmCopia.Registro(id: UUID(), versao: 1, focoX: -1, focoY: 5000,
                                  tipo: "image/png", miniatura: Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==")!),
            CapaEmCopia.Registro(id: UUID(), versao: 1, focoX: 5000, focoY: 5000,
                                  tipo: "text/html", miniatura: Data("teste".utf8)),
            CapaEmCopia.Registro(id: UUID(), versao: 1, focoX: 5000, focoY: 5000,
                                  tipo: "image/png", miniatura: Data([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
            CapaEmCopia.Registro(id: UUID(), versao: 1, focoX: 5000, focoY: 5000,
                                  tipo: "image/png", miniatura: Data(repeating: 0, count: 600_000)),
        ] {
            XCTAssertThrowsError(try copia.guardar(capa))
        }
        XCTAssertNil(try copia.ler())
    }
}
