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

    func testFotoTrocadaOuTiradaDoLivroSaiDaMemoria() throws {
        let vistas = ImagensVistas()
        let fotos = [UUID(), UUID(), UUID()]
        let pedidos = fotos.map { PedidoDoDrive.lerImagem($0) }
        func ver(_ i: Int, _ resposta: RespostaDoServico) -> RespostaDoServico {
            vistas.conferir(pedidos[i], resposta, antes: "conta-a", agora: "conta-a")
        }
        func ler(_ consulta: String, _ json: String, conta: String = "conta-a") {
            vistas.acompanharCapas(consulta, RespostaDoServico(.dados(Data(json.utf8))), antes: conta, agora: conta)
        }
        func livro(_ id: String, _ foto: UUID?) -> String {
            #"{"id":"\#(id)","photo_id":\#(foto.map { "\"\($0.uuidString.lowercased())\"" } ?? "null")}"#
        }
        func estante(_ livros: String...) -> String { #"{"livros":[\#(livros.joined(separator: ","))]}"# }

        ler("resumoDaBiblioteca", estante(livro("a", fotos[0]), livro("b", fotos[1]), livro("c", fotos[2])))
        for i in 0...2 { _ = ver(i, imagem) }
        // Outra conta, uma falha e uma resposta sem o campo não apagam nada.
        ler("resumoDaBiblioteca", estante(), conta: "conta-b")
        vistas.acompanharCapas("resumoDaBiblioteca", semInternet, antes: "conta-a", agora: "conta-a")
        ler("leituraAtual", #"{"livro":{"id":"a"}}"#)
        for i in 0...2 { XCTAssertEqual(ver(i, semInternet), imagem) }

        // Trocada pela tela de leitura ou tirada no cronômetro.
        ler("leituraAtual", #"{"livro":\#(livro("a", UUID()))}"#)
        XCTAssertEqual(ver(0, semInternet), semInternet)
        ler("sessaoDeLeitura", #"{"sessao":{"id":"s","work_id":"b","photo_id":null}}"#)
        XCTAssertEqual(ver(1, semInternet), semInternet)
        XCTAssertEqual(ver(2, semInternet), imagem)
        // Excluído o livro, ele some da estante e a foto vai junto.
        ler("resumoDaBiblioteca", estante(livro("a", nil)))
        XCTAssertEqual(ver(2, semInternet), semInternet)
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
