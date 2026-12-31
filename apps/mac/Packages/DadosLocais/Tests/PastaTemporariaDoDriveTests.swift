import Darwin
import Foundation
import XCTest

@testable import DadosLocais

final class PastaTemporariaDoDriveTests: XCTestCase {
    func testPastaPrivadaForaDoBackupEAbandonoSoDepoisDaTrava() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }

        let ativa = try PastaTemporariaDoDrive(raiz: raiz)
        var anterior: PastaTemporariaDoDrive? = try PastaTemporariaDoDrive(raiz: raiz)
        let sobra = try XCTUnwrap(anterior?.url)
        XCTAssertNotEqual(ativa.url, sobra)
        XCTAssertTrue(try ativa.url.resourceValues(forKeys: [.isExcludedFromBackupKey])
            .isExcludedFromBackup == true)
        let modo = try FileManager.default.attributesOfItem(atPath: ativa.url.path)[.posixPermissions] as? Int
        XCTAssertEqual(modo, 0o700)

        let dados = sobra.appendingPathComponent("dados")
        try Data([1]).write(to: dados)
        try ativa.coordenar {
            XCTAssertTrue(FileManager.default.fileExists(atPath: dados.path))
        }
        anterior = nil
        try ativa.coordenar {
            XCTAssertFalse(FileManager.default.fileExists(atPath: sobra.path))
            XCTAssertTrue(FileManager.default.fileExists(atPath: ativa.url.path))
        }
    }

    func testRecolherApagaASobraSemCriarPasta() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        try PastaTemporariaDoDrive.recolher(raiz)
        XCTAssertFalse(FileManager.default.fileExists(atPath: raiz.path))
        var anterior: PastaTemporariaDoDrive? = try PastaTemporariaDoDrive(raiz: raiz)
        let sobra = try XCTUnwrap(anterior?.url)
        anterior = nil

        try PastaTemporariaDoDrive.recolher(raiz)

        XCTAssertFalse(FileManager.default.fileExists(atPath: sobra.path))
        XCTAssertEqual(try PastaTemporariaDoDrive.pastasDeProcesso(em: raiz), [])
    }

    func testRecuperaPastaDepoisDeOutroProcessoMorrer() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let atual = try PastaTemporariaDoDrive(raiz: raiz)
        let anterior = raiz.appendingPathComponent("processo-" + UUID().uuidString)
        XCTAssertEqual(mkdir(anterior.path, 0o700), 0)

        let pronto = Pipe()
        let filho = Process()
        filho.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
        filho.arguments = ["-e", """
            umask(077);
            open(my $trava, '>>', $ARGV[0]) or die;
            flock($trava, 2) or die;
            $| = 1;
            print "P";
            sleep 30;
            """, anterior.appendingPathComponent(".trava").path]
        filho.standardOutput = pronto
        try filho.run()
        defer {
            if filho.isRunning {
                kill(filho.processIdentifier, SIGKILL)
                filho.waitUntilExit()
            }
        }
        XCTAssertEqual(try pronto.fileHandleForReading.read(upToCount: 1), Data("P".utf8))
        try atual.coordenar {
            XCTAssertTrue(FileManager.default.fileExists(atPath: anterior.path))
        }
        XCTAssertEqual(kill(filho.processIdentifier, SIGKILL), 0)
        filho.waitUntilExit()
        try atual.coordenar {
            XCTAssertFalse(FileManager.default.fileExists(atPath: anterior.path))
        }
    }

    func testItemEstragadoNaoParaLimpezaDosOutros() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let original = try PastaTemporariaDoDrive(raiz: raiz)
        let estragado = raiz.appendingPathComponent("processo-" + UUID().uuidString)
        try Data([0]).write(to: estragado)
        let nova = try PastaTemporariaDoDrive(raiz: raiz)
        try nova.coordenar {
            XCTAssertTrue(FileManager.default.fileExists(atPath: original.url.path))
            XCTAssertTrue(FileManager.default.fileExists(atPath: estragado.path))
        }
    }

    func testRaizQueApontaParaOutraPastaOuQueAbreParaTerceirosERecusada() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let destino = pasta.appendingPathComponent("destino")
        XCTAssertEqual(mkdir(destino.path, 0o755), 0)
        let link = pasta.appendingPathComponent("link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: destino)
        for raiz in [destino, link] {
            XCTAssertThrowsError(try PastaTemporariaDoDrive(raiz: raiz)) {
                XCTAssertEqual($0 as? PastaTemporariaDoDrive.Recusa, .pasta)
            }
        }
    }
}
