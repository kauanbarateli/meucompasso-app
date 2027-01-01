import CoreGraphics
import Foundation
import ImageIO
import ShellKit
import XCTest
@testable import DadosLocais

@MainActor
final class ImagemNoDriveTests: XCTestCase {
    private func imagem() throws -> ImagemParaRecorte {
        let contexto = try XCTUnwrap(CGContext(data: nil, width: 40, height: 30, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        let pixels = try XCTUnwrap(contexto.makeImage())
        let dados = NSMutableData()
        let destino = try XCTUnwrap(CGImageDestinationCreateWithData(dados as CFMutableData, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(destino, pixels, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destino))
        return try ImagemParaRecorte(dados: dados as Data)
    }

    func testTrocaDeContaInvalidaAImagemEONovoTitularNaoPodeRecortar() async throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let configuracao = ConfiguracaoDoServico(endereco: URL(string: "http://127.0.0.1:3201")!,
            email: "ensaio@exemplo.invalid", senha: "sintetica")
        let cliente = try XCTUnwrap(ClienteDaAPI(configuracao: configuracao,
            versoes: VersoesDoApp(app: "1", contrato: 1)))
        let drive = try XCTUnwrap(DriveNoMac(cliente: cliente, origem: "https://storage.exemplo.invalid",
            bucket: "privado", raiz: raiz))
        defer { drive.encerrar() }
        let id = UUID()
        drive.imagemEscolhida = (id, try imagem())
        drive.invalidar()
        XCTAssertNil(drive.imagemEscolhida)
        let resposta = await drive.responder(.recortarImagem(selecao: id, x: 0, y: 0,
            largura: 0.75, altura: 1, finalidade: "foto_perfil"), tela: 1, janela: nil)
        guard case .falha = resposta.resultado else { return XCTFail("seleção da conta anterior aceita") }
        let ausente = UUID()
        let semImagem = await drive.responder(.recortarImagem(selecao: ausente, x: 0, y: 0,
            largura: 0.75, altura: 1, finalidade: "foto_perfil"), tela: 1, janela: nil)
        XCTAssertEqual(resposta.resultado, semImagem.resultado)
        let descarteAnterior = await drive.responder(.descartarImagem(id), tela: 1, janela: nil)
        let descarteAusente = await drive.responder(.descartarImagem(ausente), tela: 1, janela: nil)
        XCTAssertEqual(descarteAnterior.resultado, descarteAusente.resultado)
        XCTAssertTrue(drive.transferencias.isEmpty)
    }
    func testMiniaturaDaCapaSoValeParaOObjetoTransferidoEAContaAtual() throws {
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: raiz) }
        let configuracao = ConfiguracaoDoServico(endereco: URL(string: "http://127.0.0.1:3201")!,
            email: "ensaio@exemplo.invalid", senha: "sintetica")
        let cliente = try XCTUnwrap(ClienteDaAPI(configuracao: configuracao,
            versoes: VersoesDoApp(app: "1", contrato: 1)))
        let drive = try XCTUnwrap(DriveNoMac(cliente: cliente, origem: "https://storage.exemplo.invalid",
            bucket: "privado", raiz: raiz))
        defer { drive.encerrar() }
        let transferencia = UUID(), objeto = UUID(), outro = UUID()
        let dados = try imagem().miniatura
        drive.miniaturasConcluidas[transferencia] = (objeto, dados)
        XCTAssertEqual(drive.miniaturaDaCapa(transferencia: transferencia, objeto: objeto), dados)
        XCTAssertNil(drive.miniaturaDaCapa(transferencia: transferencia, objeto: outro))
        drive.invalidar()
        XCTAssertNil(drive.miniaturaDaCapa(transferencia: transferencia, objeto: objeto))
    }
}
