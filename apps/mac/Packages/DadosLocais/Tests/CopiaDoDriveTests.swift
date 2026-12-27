import CryptoKit
import Darwin
import Foundation
import os
import XCTest

@testable import DadosLocais

final class CopiaDoDriveTests: XCTestCase {
    func testUsaMesmoDescritorQuandoNomePassaAApontarParaOutroArquivo() throws {
        try comPasta { pasta in
            let original = pasta.appendingPathComponent("original.pdf")
            let afastado = pasta.appendingPathComponent("afastado.pdf")
            let temporario = pasta.appendingPathComponent("temporario")
            let dados = Data(repeating: 7, count: 81_920)
            try dados.write(to: original)
            var chamadas = 0
            do {
                let copia = try CopiaDoDrive.copiar(
                    de: original, para: temporario, tamanho: dados.count, tipo: .pdf
                ) {
                    chamadas += 1
                    if chamadas == 2 {
                        try FileManager.default.moveItem(at: original, to: afastado)
                        try Data(repeating: 0, count: dados.count).write(to: original)
                    }
                }
                XCTAssertEqual(try Data(contentsOf: temporario), dados)
                XCTAssertEqual(copia.tamanho, dados.count)
                XCTAssertEqual(copia.resumo, SHA256.hash(data: dados))
            } catch CopiaDoDrive.Recusa.arquivoAlterado {
                XCTAssertFalse(FileManager.default.fileExists(atPath: temporario.path))
            }
        }
    }

    func testMudancaDeDataComMesmoTamanhoELimpezaDaCopia() throws {
        try comPasta { pasta in
            let original = pasta.appendingPathComponent("original.pdf")
            let temporario = pasta.appendingPathComponent("temporario")
            let dados = Data(repeating: 7, count: 81_920)
            try dados.write(to: original)
            var chamadas = 0
            XCTAssertThrowsError(try CopiaDoDrive.copiar(
                de: original, para: temporario, tamanho: dados.count, tipo: .pdf
            ) {
                chamadas += 1
                if chamadas == 3 {
                    try FileManager.default.setAttributes(
                        [.modificationDate: Date(timeIntervalSince1970: 1_500_000_000)],
                        ofItemAtPath: original.path)
                }
            }) { XCTAssertEqual($0 as? CopiaDoDrive.Recusa, .arquivoAlterado) }
            XCTAssertFalse(FileManager.default.fileExists(atPath: temporario.path))
        }
    }

    func testRecusaPastaPacoteLinkENomeDeCanal() throws {
        try comPasta { pasta in
            let pacote = pasta.appendingPathComponent("exemplo.app")
            try FileManager.default.createDirectory(at: pacote, withIntermediateDirectories: false)
            let link = pasta.appendingPathComponent("link")
            try FileManager.default.createSymbolicLink(at: link, withDestinationURL: pacote)
            let canal = pasta.appendingPathComponent("canal")
            XCTAssertEqual(mkfifo(canal.path, 0o600), 0)

            for invalido in [pasta, pacote, link, canal] {
                XCTAssertThrowsError(try CopiaDoDrive.copiar(
                    de: invalido, para: pasta.appendingPathComponent("temporario"),
                    tamanho: 1, tipo: .pdf, interromperSeNecessario: {}
                )) { XCTAssertEqual($0 as? CopiaDoDrive.Recusa, .selecao) }
            }
        }
    }

    func testInterrupcaoDuranteCopiaRetiraTemporario() throws {
        try comPasta { pasta in
            let original = pasta.appendingPathComponent("original.pdf")
            let temporario = pasta.appendingPathComponent("temporario")
            try Data([1]).write(to: original)
            var chamadas = 0
            XCTAssertThrowsError(try CopiaDoDrive.copiar(
                de: original, para: temporario, tamanho: 1, tipo: .pdf
            ) {
                chamadas += 1
                if chamadas == 3 { throw CopiaDoDrive.Recusa.cancelada }
            }) { XCTAssertEqual($0 as? CopiaDoDrive.Recusa, .cancelada) }
            XCTAssertFalse(FileManager.default.fileExists(atPath: temporario.path))
        }
    }

    func testPrazoVencidoAntesDaCopia() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        do {
            _ = try await CopiaDoDrive.copiar(
                de: pasta.appendingPathComponent("origem"), para: pasta.appendingPathComponent("temporario"),
                tamanho: 1, tipo: .pdf, prazo: .zero)
            XCTFail("Prazo vencido deveria recusar a cópia")
        } catch {
            XCTAssertEqual(error as? CopiaDoDrive.Recusa, .prazo)
        }
    }

    func testIdentidadeEscolhidaRecusaOutroInodeMesmoComTamanhoIgual() throws {
        try comPasta { pasta in
            let arquivo = pasta.appendingPathComponent("escolhido")
            try Data([1]).write(to: arquivo)
            let identidade = try CopiaDoDrive.identificar(arquivo)
            try FileManager.default.moveItem(at: arquivo, to: pasta.appendingPathComponent("antigo"))
            try Data([2]).write(to: arquivo)
            XCTAssertThrowsError(try CopiaDoDrive.copiar(de: arquivo, para: pasta.appendingPathComponent("temporario"),
                tamanho: 1, tipo: .pdf, identidade: identidade, interromperSeNecessario: {})) {
                XCTAssertEqual($0 as? CopiaDoDrive.Recusa, .arquivoAlterado)
            }
        }
    }

    func testTipoIncorretoNaCopiaRecusaAntesDoEnvio() throws {
        try comPasta { pasta in
            let arquivo = pasta.appendingPathComponent("escolhido.pdf")
            try Data([1, 2, 3]).write(to: arquivo)
            XCTAssertThrowsError(try CopiaDoDrive.copiar(de: arquivo, para: pasta.appendingPathComponent("temporario"),
                tamanho: 3, tipo: .pdf, conferirTipo: true, interromperSeNecessario: {})) {
                XCTAssertEqual($0 as? CopiaDoDrive.Recusa, .tipo)
            }
        }
    }

    func testDevolvePrazoSemLiberarReservaEnquantoReadEstaPreso() async throws {
        try await verificarLeituraPresa(cancelar: false)
    }

    func testDevolveCancelamentoSemLiberarReservaEnquantoReadEstaPreso() async throws {
        try await verificarLeituraPresa(cancelar: true)
    }

    private func verificarLeituraPresa(cancelar: Bool) async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let arquivo = pasta.appendingPathComponent("escolhido")
        try Data([1]).write(to: arquivo)
        let entrou = XCTestExpectation(description: "leitura iniciada")
        let soltou = XCTestExpectation(description: "reserva liberada")
        let reservaLiberada = OSAllocatedUnfairLock(initialState: false)
        let desbloquear = DispatchSemaphore(value: 0)
        let relogio = ContinuousClock()
        let inicio = relogio.now
        let prazo: Duration = cancelar ? .seconds(10) : .milliseconds(400)
        let tarefa = Task.detached {
            try await CopiaDoDrive.copiar(de: arquivo, para: pasta.appendingPathComponent("temporario"),
                tamanho: 1, tipo: .pdf, prazo: prazo, aoEncerrarSemCopia: {
                    reservaLiberada.withLock { $0 = true }
                    soltou.fulfill()
                }
            ) { arquivo, quantidade in
                entrou.fulfill()
                // Só o leitor sintético bloqueia, para imitar um disco que parou de responder.
                _ = desbloquear.wait(timeout: .now() + 3)
                return try arquivo.read(upToCount: quantidade)
            }
        }
        defer { desbloquear.signal() }
        let leu = await XCTWaiter.fulfillment(of: [entrou], timeout: 2)
        XCTAssertEqual(leu, .completed)
        if cancelar { tarefa.cancel() }
        switch await tarefa.result {
        case .success: XCTFail("A cópia bloqueada ainda não pode ter terminado.")
        case .failure(let erro): XCTAssertEqual(erro as? CopiaDoDrive.Recusa, cancelar ? .cancelada : .prazo)
        }
        XCTAssertLessThan(relogio.now - inicio, .seconds(2))
        XCTAssertFalse(reservaLiberada.withLock { $0 })
        desbloquear.signal()
        let liberou = await XCTWaiter.fulfillment(of: [soltou], timeout: 2)
        XCTAssertEqual(liberou, .completed)
    }

    private func comPasta(_ testar: (URL) throws -> Void) throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: pasta) }
        try testar(pasta)
    }
}
