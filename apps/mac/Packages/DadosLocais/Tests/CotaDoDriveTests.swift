import Foundation
import XCTest

@testable import DadosLocais

final class CotaDoDriveTests: XCTestCase {
    func testLimiteDeSelecao() {
        XCTAssertNoThrow(try CotaDoDrive.conferirSelecao(20))
        for fora in [-1, 0, 21] {
            XCTAssertThrowsError(try CotaDoDrive.conferirSelecao(fora)) {
                XCTAssertEqual($0 as? CotaDoDrive.Recusa, .selecao)
            }
        }
    }

    func testDoisProcessosCompartilhamTetoDeCopiasEBytes() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let primeira = try CotaDoDrive(pasta: PastaTemporariaDoDrive(raiz: raiz)) { _ in 2_000_000_000 }
        let segunda = try CotaDoDrive(pasta: PastaTemporariaDoDrive(raiz: raiz)) { _ in 2_000_000_000 }

        let uma = try primeira.reservar(bytes: 50_000_000, paraCopiar: true)
        _ = try segunda.reservar(bytes: 50_000_000, paraCopiar: true)
        _ = try primeira.reservar(bytes: 50_000_000, paraCopiar: true)
        XCTAssertThrowsError(try segunda.reservar(bytes: 1, paraCopiar: true)) {
            XCTAssertEqual($0 as? CotaDoDrive.Recusa, .aguardarVaga)
        }
        try primeira.concluirCopia(uma)
        _ = try segunda.reservar(bytes: 50_000_000, paraCopiar: true)
        XCTAssertThrowsError(try segunda.reservar(bytes: 1, paraCopiar: false)) {
            XCTAssertEqual($0 as? CotaDoDrive.Recusa, .aguardarVaga)
        }
        XCTAssertThrowsError(try segunda.liberar(uma))
        try Data([1]).write(to: uma.arquivo)
        try primeira.liberar(uma)
        try primeira.liberar(uma)
        XCTAssertFalse(FileManager.default.fileExists(atPath: uma.arquivo.path))
        XCTAssertNoThrow(try segunda.reservar(bytes: 1, paraCopiar: false))
    }

    func testRegistroInvalidoNaoImpedeReservaValida() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let pasta = try PastaTemporariaDoDrive(raiz: raiz)
        let cota = CotaDoDrive(pasta: pasta) { _ in 2_000_000_000 }
        try Data("inválido".utf8).write(to: pasta.url.appendingPathComponent("estragada.reserva"))
        XCTAssertNoThrow(try cota.reservar(bytes: 20, paraCopiar: true))
    }

    func testCalculaFolgaComReservasPendentes() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let cota = try CotaDoDrive(pasta: PastaTemporariaDoDrive(raiz: raiz)) { _ in 1_000_000_012 }
        let reserva = try cota.reservar(bytes: 12, paraCopiar: true)
        XCTAssertThrowsError(try cota.reservar(bytes: 1, paraCopiar: false)) {
            XCTAssertEqual($0 as? CotaDoDrive.Recusa, .disco)
        }
        try cota.liberar(reserva)
        XCTAssertNoThrow(try cota.reservar(bytes: 1, paraCopiar: false))
    }
}
