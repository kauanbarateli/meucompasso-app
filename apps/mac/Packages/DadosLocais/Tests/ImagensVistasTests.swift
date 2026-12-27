import Foundation
import ShellKit
import XCTest

@testable import DadosLocais

@MainActor
final class ImagensVistasTests: XCTestCase {
    private let pedido = PedidoDoDrive.lerImagem(UUID())
    private let imagem = RespostaDoServico(.dados(Data(#""data:image/jpeg;base64,AAAA""#.utf8)))
    private let semInternet = RespostaDoServico(.falha(codigo: "sem_internet", mensagem: "x"))

    func testSemInternetDevolveAVistaSoAContaQueAViu() {
        let vistas = ImagensVistas()
        _ = vistas.conferir(pedido, imagem, antes: "conta-a", agora: "conta-a")
        XCTAssertEqual(vistas.conferir(pedido, semInternet, antes: "conta-a", agora: "conta-a"), imagem)
        XCTAssertEqual(vistas.conferir(pedido, semInternet, antes: "conta-b", agora: "conta-b"), semInternet)
        vistas.limpar()
        XCTAssertEqual(vistas.conferir(pedido, semInternet, antes: "conta-a", agora: "conta-a"), semInternet)
    }

    func testCheiaTiraSoAMaisAntigaEApenasParaEntrarUmaNova() {
        let vistas = ImagensVistas()
        let pedidos = (0..<65).map { _ in PedidoDoDrive.lerImagem(UUID()) }
        func ver(_ i: Int, _ resposta: RespostaDoServico) -> RespostaDoServico {
            vistas.conferir(pedidos[i], resposta, antes: "conta-a", agora: "conta-a")
        }
        for i in 0..<64 { _ = ver(i, imagem) }
        // Rever uma que já está não tira ninguém.
        _ = ver(63, imagem)
        XCTAssertEqual(ver(0, semInternet), imagem)
        _ = ver(64, imagem)
        XCTAssertEqual(ver(0, semInternet), semInternet)
        for i in [1, 63, 64] { XCTAssertEqual(ver(i, semInternet), imagem) }
    }

    func testRespostaQueChegaComOutraContaNaoFicaGuardada() {
        let vistas = ImagensVistas()
        _ = vistas.conferir(pedido, imagem, antes: "conta-a", agora: "conta-b")
        XCTAssertEqual(vistas.conferir(pedido, semInternet, antes: "conta-a", agora: "conta-a"), semInternet)
    }

    func testOQueOServicoDizQueNaoExisteSai() {
        let vistas = ImagensVistas()
        let sumiu = RespostaDoServico(.falha(codigo: "nao_encontrado", mensagem: "x"))
        _ = vistas.conferir(pedido, imagem, antes: "conta-a", agora: "conta-a")
        XCTAssertEqual(vistas.conferir(pedido, sumiu, antes: "conta-a", agora: "conta-a"), sumiu)
        XCTAssertEqual(vistas.conferir(pedido, semInternet, antes: "conta-a", agora: "conta-a"), semInternet)
    }
}
