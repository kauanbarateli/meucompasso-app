import Foundation
import XCTest

@testable import DadosLocais

@MainActor
final class SalvamentoDoDriveTests: XCTestCase {
    func testGravadorLentoNaoBloqueiaLinhaPrincipal() async throws {
        let comecou = expectation(description: "gravador começou")
        let podeTerminar = DispatchSemaphore(value: 0)
        let trabalho = Task {
            try await QuarentenaDoDrive.salvarForaDaLinhaPrincipal {
                comecou.fulfill()
                guard podeTerminar.wait(timeout: .now() + 5) == .success else { throw CancellationError() }
            }
        }
        let iniciou = await XCTWaiter.fulfillment(of: [comecou], timeout: 3)
        XCTAssertEqual(iniciou, .completed)
        // A linha principal precisa conseguir liberar o gravador enquanto ele ainda espera.
        podeTerminar.signal()
        try await trabalho.value
    }

    func testSalvaComQuarentenaEmFatEExfat() throws {
        let ambiente = ProcessInfo.processInfo.environment
        guard ambiente["MC_DRIVE_TESTE_VOLUMES"] == "1" || ambiente["GITHUB_ACTIONS"] == "true" else {
            throw XCTSkip("Imagens de volume são exercitadas apenas no GitHub.")
        }
        for formato in ["MS-DOS FAT32", "ExFAT"] {
            let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: pasta) }
            let imagem = pasta.appendingPathComponent("volume.dmg")
            let montagem = pasta.appendingPathComponent("montagem")
            try FileManager.default.createDirectory(at: montagem, withIntermediateDirectories: false)
            try hdiutil(["create", "-quiet", "-size", "40m", "-fs", formato,
                "-volname", "TESTEDRIVE", "-type", "UDIF", imagem.path])
            try hdiutil(["attach", "-quiet", "-nobrowse", "-noautoopen", "-mountpoint", montagem.path, imagem.path])
            defer { try? hdiutil(["detach", "-quiet", montagem.path]) }
            let origem = pasta.appendingPathComponent("conferido")
            let destino = montagem.appendingPathComponent("arquivo.pdf")
            let bytes = Data("%PDF-1.7\nconteúdo sintético".utf8)
            try bytes.write(to: origem)
            try QuarentenaDoDrive.salvar(origem, em: destino, substituir: false)
            XCTAssertEqual(try Data(contentsOf: destino), bytes, formato)
            XCTAssertTrue(try QuarentenaDoDrive.marcado(destino), formato)
        }
    }

    private func hdiutil(_ argumentos: [String]) throws {
        let processo = Process()
        processo.executableURL = URL(fileURLWithPath: "/usr/bin/hdiutil")
        processo.arguments = argumentos
        processo.standardOutput = Pipe()
        processo.standardError = Pipe()
        try processo.run()
        processo.waitUntilExit()
        XCTAssertEqual(processo.terminationStatus, 0, "hdiutil falhou em \(argumentos.first ?? "")")
        guard processo.terminationStatus == 0 else { throw CancellationError() }
    }
}
