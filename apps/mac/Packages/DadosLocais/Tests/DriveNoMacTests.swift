import Foundation
import ShellKit
import XCTest

@testable import DadosLocais

@MainActor
final class DriveNoMacTests: XCTestCase {
    func testTrocaDescartaIdentificadoresDeSelecaoETransferencia() async throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: raiz, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let origem = raiz.appendingPathComponent("sintetico.pdf")
        try Data("%PDF-1.7".utf8).write(to: origem)
        let identidade = try CopiaDoDrive.identificar(origem)
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: URL(string: "http://127.0.0.1:3201")!,
                email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "1", contrato: 1)))
        let drive = try XCTUnwrap(DriveNoMac(cliente: cliente, origem: "https://storage.exemplo.invalid",
            bucket: "privado", raiz: raiz))
        defer { drive.encerrar() }
        let escolha = DriveNoMac.Escolha(url: origem, nome: "sintetico.pdf", tipo: .pdf,
            tamanho: identidade.tamanho, identidade: identidade, vence: ContinuousClock().now + .seconds(600))
        let selecao = UUID()
        drive.escolhas[selecao] = escolha
        let transferencia = EnvioNativoDoDrive(escolha: escolha, pasta: nil, item: nil, nome: nil)
        transferencia.etapa = .falhou
        drive.transferencias[transferencia.id] = transferencia

        // A casca invalida a geração do Drive ao trocar de titular.
        drive.invalidar()
        let ausente = UUID()
        let pares: [(PedidoDoDrive, PedidoDoDrive)] = [
            (.iniciar(selecao: selecao, pasta: nil, item: nil, nome: nil),
             .iniciar(selecao: ausente, pasta: nil, item: nil, nome: nil)),
            (.repetir(transferencia: transferencia.id, nome: nil), .repetir(transferencia: ausente, nome: nil)),
            (.estado(transferencia.id), .estado(ausente)),
            (.cancelar(transferencia.id), .cancelar(ausente)),
        ]
        for (anterior, inexistente) in pares {
            let antiga = await drive.responder(anterior, tela: 2, janela: nil).resultado
            let semAlvo = await drive.responder(inexistente, tela: 2, janela: nil).resultado
            XCTAssertEqual(antiga, semAlvo)
            guard case .falha = antiga else { return XCTFail("Identificador anterior ainda foi aceito") }
        }
        XCTAssertTrue(drive.escolhas.isEmpty)
        XCTAssertTrue(drive.transferencias.isEmpty)
    }

    func testInvalidarLiberaReservasDeEnviosFalhos() async throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: raiz, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let origem = raiz.appendingPathComponent("sintetico.pdf")
        try Data("%PDF-1.7".utf8).write(to: origem)
        let identidade = try CopiaDoDrive.identificar(origem)
        let configuracao = ConfiguracaoDoServico(
            endereco: URL(string: "http://127.0.0.1:3201")!, email: "ensaio@exemplo.invalid", senha: "sintetica")
        let cliente = try XCTUnwrap(ClienteDaAPI(configuracao: configuracao,
            versoes: VersoesDoApp(app: "1", contrato: 1)))
        let drive = try XCTUnwrap(DriveNoMac(cliente: cliente, origem: "https://storage.exemplo.invalid",
            bucket: "privado", raiz: raiz))
        defer { drive.encerrar() }
        let cota = try CotaDoDrive(pasta: PastaTemporariaDoDrive(raiz: raiz.appendingPathComponent("cota"))) { _ in
            2_000_000_000
        }
        var arquivos: [URL] = []
        for _ in 0..<4 {
            let reserva = try cota.reservar(bytes: 50_000_000, paraCopiar: false)
            try Data("cópia sintética".utf8).write(to: reserva.arquivo)
            arquivos.append(reserva.arquivo)
            let escolha = DriveNoMac.Escolha(url: origem, nome: "sintetico.pdf", tipo: .pdf,
                tamanho: identidade.tamanho, identidade: identidade, vence: ContinuousClock().now + .seconds(600))
            let envio = EnvioNativoDoDrive(escolha: escolha, pasta: nil, item: nil, nome: nil)
            envio.etapa = .falhou
            envio.copia = (cota, reserva, "resumo")
            drive.transferencias[envio.id] = envio
        }
        // O que falhou ainda não foi enviado; o concluído, sim.
        XCTAssertEqual(drive.enviosPorTerminar, 4)
        drive.transferencias.values.first?.etapa = .concluida
        XCTAssertEqual(drive.enviosPorTerminar, 3)
        drive.transferencias.values.first { $0.etapa == .concluida }?.etapa = .falhou
        drive.invalidar()
        XCTAssertEqual(drive.enviosPorTerminar, 0)
        for _ in 0..<100 where arquivos.contains(where: { FileManager.default.fileExists(atPath: $0.path) }) {
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertTrue(arquivos.allSatisfy { !FileManager.default.fileExists(atPath: $0.path) })
        XCTAssertNoThrow(try cota.reservar(bytes: 200_000_000, paraCopiar: false))
    }
}
