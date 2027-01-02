import DadosLocais
import Foundation
import ShellKit
import XCTest

/// A imagem da capa escolhida, pedida pelo app com o acesso do aparelho (ADR 0147).
final class CapaDoLivroTests: XCTestCase {
    private let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46])
    private let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00])

    override func setUp() { Servidor.zerar() }

    private func cliente(_ portador: PortadorDeMentira = PortadorDeMentira()) throws -> ClienteDaAPI {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        return try XCTUnwrap(
            ClienteDaAPI(
                origem: try XCTUnwrap(URL(string: "http://127.0.0.1:3201")), portador: portador,
                versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
    }

    func testCapaDisponivelVemComOAcessoDoAparelho() async throws {
        Servidor.responderBytes(200, jpeg, "image/jpeg")

        let capa = await (try cliente()).capa(240_727, tela: 1)

        XCTAssertEqual(capa, .imagem(jpeg, tipo: "image/jpeg"))
        XCTAssertEqual(Servidor.pedidos.count, 1)
        let pedido = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/v1/capas/240727")
        XCTAssertEqual(pedido.metodo, "GET")
        XCTAssertEqual(pedido.cabecalhos["authorization"], "Bearer acesso-1")
        XCTAssertNil(pedido.cabecalhos["cookie"])
    }

    /// O tipo entregue à página é o dos bytes, e não o que o cabeçalho disser.
    func testCapaEmPng() async throws {
        Servidor.responderBytes(200, png, "image/jpeg")
        let capa = await (try cliente()).capa(1, tela: 1)
        XCTAssertEqual(capa, .imagem(png, tipo: "image/png"))
    }

    func testSemCapa() async throws {
        Servidor.responderBytes(404, Data(), "text/plain")
        let capa = await (try cliente()).capa(1, tela: 1)
        XCTAssertEqual(capa, .semImagem(status: 404))
    }

    func testServicoForaDoArOuRespostaQueNaoEImagem() async throws {
        let grande = jpeg + Data(count: 2 * 1024 * 1024)
        for (status, dados, tipo) in [
            (503, Data(), "text/plain"), (500, Data(#"{"error":{"code":"indisponivel"}}"#.utf8), "application/json"),
            (403, Data(#"{"error":{"code":"conta_suspensa"}}"#.utf8), "application/json"),
            (200, Data("<!doctype html>".utf8), "text/html"), (200, Data(), "image/jpeg"),
            (200, grande, "image/jpeg"),
        ] {
            Servidor.responderBytes(status, dados, tipo)
            let capa = await (try cliente()).capa(1, tela: 1)
            XCTAssertEqual(capa, .semImagem(status: 503), "\(status) \(tipo) \(dados.count)")
        }
    }

    func testSemInternetOuSemResposta() async throws {
        for erro in [URLError.Code.notConnectedToInternet, .timedOut] {
            Servidor.falhar(erro)
            let capa = await (try cliente()).capa(1, tela: 1)
            XCTAssertEqual(capa, .semImagem(status: 503), "\(erro.rawValue)")
        }
    }

    func testARedirecaoNaoESeguida() async throws {
        Servidor.redirecionar("https://outro.exemplo.invalid/imagem.jpg")
        let capa = await (try cliente()).capa(1, tela: 1)
        XCTAssertEqual(capa, .semImagem(status: 503))
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    /// Como nas outras leituras: o token recusado é renovado uma vez.
    func testPedidoSemSessaoRenovaOAcessoUmaVez() async throws {
        Servidor.responderBytes(401, Data(), "text/plain")
        Servidor.responderBytes(200, jpeg, "image/jpeg")

        let capa = await (try cliente()).capa(1, tela: 1)

        XCTAssertEqual(capa, .imagem(jpeg, tipo: "image/jpeg"))
        XCTAssertEqual(Servidor.pedidos.map { $0.cabecalhos["authorization"] }, ["Bearer acesso-1", "Bearer acesso-2"])
    }

    func testPedidoSemSessaoNaoEntregaImagem() async throws {
        let portador = PortadorDeMentira()
        Servidor.responderBytes(401, Data(), "text/plain")
        Servidor.responderBytes(401, Data(), "text/plain")

        let capa = await (try cliente(portador)).capa(1, tela: 1)

        XCTAssertEqual(capa, .semImagem(status: 401))
        let encerrados = await portador.encerrados
        XCTAssertEqual(encerrados, ["acesso-2"])
    }

    func testSemAcessoNoMacNadaSaiDele() async throws {
        let portador = PortadorDeMentira()
        await portador.pausar()

        let capa = await (try cliente(portador)).capa(1, tela: 1)

        XCTAssertEqual(capa, .semImagem(status: 401))
        XCTAssertEqual(Servidor.pedidos.count, 0)
    }

    func testIdentificadorInvalidoNaoSaiDoMac() async throws {
        let cliente = try cliente()
        for numero in [0, -1, 2_147_483_648, Int.max] {
            let capa = await cliente.capa(numero, tela: 1)
            XCTAssertEqual(capa, .semImagem(status: 404), "\(numero)")
        }
        XCTAssertEqual(Servidor.pedidos.count, 0)
    }

    func testAContaQueMudouNoCaminhoNaoRecebeAImagem() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        let retida = Servidor.Retida()
        Servidor.responderBytes(200, jpeg, "image/jpeg", retida: retida)

        let pedida = Task { await cliente.capa(1, tela: 1) }
        await retida.chegou()
        await portador.trocarConta("conta-b")
        retida.soltar()

        let capa = await pedida.value
        XCTAssertEqual(capa, .semImagem(status: 401))
    }

    func testAPaginaJaTrocadaNaoPedeMaisNada() async throws {
        let cliente = try cliente()
        Servidor.responderBytes(200, jpeg, "image/jpeg")
        _ = await cliente.capa(1, tela: 2)

        let atrasada = await cliente.capa(1, tela: 1)

        XCTAssertEqual(atrasada, .semImagem(status: 401))
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }
}
