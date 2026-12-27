import DadosLocais
import Foundation
import XCTest

final class ClienteDaCopiaTests: XCTestCase {
    func testContaDeEnsaioSemCookiePreservaFalhaDeRede() async throws {
        Servidor.zerar()
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"))
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        Servidor.falhar(.notConnectedToInternet)
        let pedido = PedidoDeCopia(cursor: nil, titular: "conta-a")
        let fria = await cliente.receberCopia(pedido, tela: 1)
        XCTAssertNil(fria.titular)
        guard case .falha("sem_internet") = fria.resposta else {
            return XCTFail("Sem rede antes do cookie chega como \(fria.resposta)")
        }

        Servidor.falhar(.timedOut)
        let expirou = await cliente.receberCopia(pedido, tela: 1)
        XCTAssertNil(expirou.titular)
        guard case .falha("sem_resposta") = expirou.resposta else {
            return XCTFail("Tempo esgotado sem cookie chega como \(expirou.resposta)")
        }

        Servidor.responder(401, #"{"error":{"code":"sem_sessao"}}"#)
        Servidor.falhar(.networkConnectionLost)
        let entradaInterrompida = await cliente.receberCopia(pedido, tela: 1)
        XCTAssertNil(entradaInterrompida.titular)
        guard case .falha("sem_internet") = entradaInterrompida.resposta else {
            return XCTFail("Queda durante a entrada chega como \(entradaInterrompida.resposta)")
        }

        Servidor.entrar("conta-a")
        _ = await cliente.conta(tela: 1)
        Servidor.falhar(.notConnectedToInternet)
        let aposEntrar = await cliente.receberCopia(pedido, tela: 1)
        XCTAssertEqual(aposEntrar.titular, "conta-a")
        guard case .falha("sem_internet") = aposEntrar.resposta else {
            return XCTFail("Queda na conta aberta chega como \(aposEntrar.resposta)")
        }
    }

    func testFalhasDoServicoEQuedaDuranteEntradaChegamAntesDaConta() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"))
        func cliente() throws -> ClienteDaAPI {
            try XCTUnwrap(ClienteDaAPI(
                configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
                versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        }
        let pedido = PedidoDeCopia(cursor: nil, titular: "conta-a")
        for (status, codigo) in [(426, "app_desatualizado"), (429, "muitas_tentativas"), (503, "indisponivel")] {
            Servidor.zerar()
            Servidor.responder(status, #"{"error":{"code":"\#(codigo)"}}"#)
            let recebimento = try await cliente().receberCopia(pedido, tela: 1)
            XCTAssertNil(recebimento.titular)
            guard case .falha(codigo) = recebimento.resposta else {
                return XCTFail("A resposta \(status) chegou como \(recebimento.resposta)")
            }
        }

        Servidor.zerar()
        let ensaio = try cliente()
        let presa = Servidor.prenderFalha(.networkConnectionLost)
        async let recebimento = ensaio.receberCopia(pedido, tela: 1)
        await presa.chegou()
        Servidor.entrar("conta-a")
        _ = await ensaio.conta(tela: 1)
        presa.soltar()
        let queda = await recebimento
        XCTAssertNil(queda.titular)
        guard case .falha("sem_internet") = queda.resposta else {
            return XCTFail("O pedido que caiu enquanto a tela entrava chegou como \(queda.resposta)")
        }
    }

    func testRecebePaginaPresaAoPedidoEContaDoEnsaio() async throws {
        Servidor.zerar()
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"))
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        let pedido = PedidoDeCopia(cursor: nil, titular: "conta-a")
        Servidor.entrar("conta-a")
        Servidor.responder(200, """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
              "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca-a","snapshot":true,
              "changes":[],"cursor":"retomada","has_more":false}
            """)
        _ = await cliente.conta(tela: 1)
        let recebimento = await cliente.receberCopia(pedido, tela: 1)
        XCTAssertEqual(recebimento.titular, "conta-a")
        guard case .pagina(let pagina) = recebimento.resposta else {
            return XCTFail("A página válida deveria chegar")
        }
        XCTAssertEqual(pagina.cursor, "retomada")
        let enviado = try XCTUnwrap(Servidor.pedidos.last)
        XCTAssertEqual(enviado.url, "http://127.0.0.1:3201/api/v1/sync/recebimento")
        XCTAssertEqual(enviado.metodo, "POST")
        XCTAssertEqual(enviado.cabecalhos["x-app-account"], "conta-a")
        XCTAssertTrue(enviado.corpo.contains(#""cursor":null"#) == true)

        Servidor.responder(200, """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
              "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca-a","snapshot":true,
              "changes":[],"cursor":"retomada","has_more":false}
            """)
        guard case .falha("sem_resposta") = await cliente.receberCopia(PedidoDeCopia(cursor: nil, titular: "conta-a"), tela: 1).resposta
        else { return XCTFail("Uma página de outro pedido foi aceita") }

        Servidor.responder(403, #"{"error":{"code":"aceite_pendente","message":"mensagem sintética"}}"#)
        guard case .falha("aceite_pendente") = await cliente.receberCopia(PedidoDeCopia(cursor: nil, titular: "conta-a"), tela: 1).resposta
        else { return XCTFail("O aceite deve pausar, sem erro genérico") }

        Servidor.responder(410, #"{"error":{"code":"conta_excluida","message":"mensagem sintética"}}"#)
        guard case .falha("conta_excluida") = await cliente.receberCopia(PedidoDeCopia(cursor: nil, titular: "conta-a"), tela: 1).resposta
        else { return XCTFail("A exclusão confirmada precisa chegar ao armazém da conta") }
    }
}
