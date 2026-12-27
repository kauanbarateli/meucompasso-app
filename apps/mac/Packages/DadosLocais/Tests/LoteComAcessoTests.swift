import DadosLocais
import Foundation
import ShellKit
import XCTest

/// O lote só lê: recusa, credencial e troca de conta valem como num GET (ADR 0134).
final class LoteComAcessoTests: XCTestCase {
    private let duas = [ConsultaDaPonte("tarefasDeHoje"), ConsultaDaPonte("tarefasDeHoje")]

    override func setUp() { Servidor.zerar() }

    private func cliente(_ portador: any Portador) throws -> ClienteDaAPI {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        return try XCTUnwrap(
            ClienteDaAPI(
                origem: URL(string: "http://127.0.0.1:3201")!, portador: portador,
                versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
    }

    private var loteDeDois: String {
        let bloco = String(decoding: Servidor.dadosDoBlocoVazio, as: UTF8.self)
        return #"{"data":[{"data":\#(bloco)},{"data":\#(bloco)}]}"#
    }

    private func todosSemSessao(_ respostas: [RespostaDoServico], linha: UInt = #line) {
        XCTAssertEqual(respostas.count, 2, line: linha)
        for resposta in respostas {
            guard case .falha("sem_sessao", _) = resposta.resultado else {
                XCTFail("\(resposta.resultado)", line: linha)
                continue
            }
        }
    }

    /// O par de `testRecusaRealDaLeituraPrevaleceSeARedeCaiNaRenovacao`. Com `sem_internet`, a
    /// página lê a cópia no lugar de um acesso que o serviço acabou de recusar.
    func testARecusaRealDoLotePrevaleceSeARedeCaiNaRenovacao() async throws {
        Servidor.semSessao()
        let respostas = try await cliente(PortadorSemRedeNaRenovacao()).consultarEmLote(duas, tela: 1)
        todosSemSessao(respostas)
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    /// O par de `testSoGetAdotaARenovacaoQueDevolveSemRedeNaPrimeiraFalha`. Sem isto, abrir sem
    /// internet com o acesso vencido espera a segunda tentativa antes de mostrar a cópia.
    func testOLotePedeACredencialDeLeitura() async throws {
        Servidor.responder(200, loteDeDois)
        let portador = PortadorSemRedeNaRenovacao()
        _ = try await cliente(portador).consultarEmLote(duas, tela: 1)
        let leituras = await portador.leituras
        XCTAssertEqual(leituras, 1)
    }

    /// O 404 de `apps/web/servidor/nao-encontrado.ts`, como responde um serviço sem a rota.
    func testServicoSemOLoteRespondeUmaAUma() async throws {
        Servidor.responder(404, #"{"error":{"code":"nao_encontrado","message":"Recurso não encontrado."}}"#)
        Servidor.responder(200, Servidor.blocoVazio)
        Servidor.responder(200, Servidor.blocoVazio)
        let respostas = try await cliente(PortadorDeMentira()).consultarEmLote(duas, tela: 1)
        XCTAssertEqual(
            respostas.map(\.resultado),
            [.dados(Servidor.dadosDoBlocoVazio), .dados(Servidor.dadosDoBlocoVazio)])
    }

    func testLembradoOServicoSemLoteNaoSeTentaDeNovo() async throws {
        Servidor.responder(404, #"{"error":{"code":"nao_encontrado","message":"Recurso não encontrado."}}"#)
        for _ in 0..<4 { Servidor.responder(200, Servidor.blocoVazio) }
        let cliente = try cliente(PortadorDeMentira())
        _ = await cliente.consultarEmLote(duas, tela: 1)
        _ = await cliente.consultarEmLote(duas, tela: 1)
        XCTAssertEqual(Servidor.pedidos.count, 5)
    }

    func testUmaAUmaParaNaPrimeiraFaltaDeRede() async throws {
        Servidor.responder(404, #"{"error":{"code":"nao_encontrado","message":"Recurso não encontrado."}}"#)
        Servidor.falhar(.notConnectedToInternet)
        let tres = duas + [ConsultaDaPonte("tarefasDeHoje")]
        let respostas = try await cliente(PortadorDeMentira()).consultarEmLote(tres, tela: 1)
        XCTAssertEqual(respostas.count, 3)
        for resposta in respostas {
            guard case .falha("sem_internet", _) = resposta.resultado else {
                XCTFail("\(resposta.resultado)")
                continue
            }
        }
        XCTAssertEqual(Servidor.pedidos.count, 2)
    }

    func testOCodigoDoPedidoChegaAoItemIndisponivel() async throws {
        let pedido = "019a1b2c-3d4e-7000-8000-000000000001"
        let erro = #"{"error":{"code":"indisponivel","message":"x"}}"#
        Servidor.responder(200, #"{"request_id":"\#(pedido)","data":[\#(erro),\#(erro)]}"#)
        let respostas = try await cliente(PortadorDeMentira()).consultarEmLote(duas, tela: 1)
        for item in Ponte.resposta(lote: respostas)["data"] as? [[String: Any]] ?? [] {
            XCTAssertEqual(item["request_id"] as? String, pedido)
        }
        XCTAssertEqual(respostas.count, 2)
    }

    func testATelaDeUmaContaNaoPedeOLoteComOTokenDeOutra() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        await portador.trocarConta("conta-b")
        todosSemSessao(await cliente.consultarEmLote(duas, tela: 1))
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    func testOLoteComIdDeOutraContaEmVooNaoChegaDepoisDaTroca() async throws {
        let idDeB = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14"
        let retida = Servidor.prender(200, #"{"data":[{"data":null}]}"#)
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        let lote = Task {
            await cliente.consultarEmLote(
                [ConsultaDaPonte("detalheDaTarefa", parametros: ["id": idDeB])], tela: 1)
        }
        await retida.chegou()
        let enviado = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertTrue(enviado.corpo.contains(idDeB))
        XCTAssertEqual(enviado.cabecalhos["authorization"], "Bearer acesso-1")
        await portador.trocarConta("conta-b")
        retida.soltar()
        let respostas = await lote.value
        XCTAssertEqual(respostas.count, 1)
        guard let resposta = respostas.first, case .falha("sem_sessao", _) = resposta.resultado else {
            return XCTFail("A resposta do lote chegou depois da troca")
        }
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    func testOLoteEmVooNaoChegaDepoisDaTrocaDeConta() async throws {
        let retida = Servidor.prender(200, loteDeDois)
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        let consultas = duas
        let lote = Task { await cliente.consultarEmLote(consultas, tela: 1) }
        await retida.chegou()
        await portador.trocarConta("conta-b")
        retida.soltar()
        todosSemSessao(await lote.value)
    }
}

/// O token é recusado pelo serviço, e a rede cai na hora de renovar.
private actor PortadorSemRedeNaRenovacao: Portador {
    private(set) var leituras = 0

    func conta() -> String? { "conta-a" }
    func credencial() throws -> Credencial { Credencial(token: "acesso-1", conta: "conta-a") }
    func credencialParaLeitura() async throws -> Credencial {
        leituras += 1
        return try credencial()
    }
    func recusada(_ token: String) throws -> Credencial { throw FalhaDeAcesso.semInternet }
    func recusadaParaLeitura(_ token: String) async throws -> Credencial { throw FalhaDeAcesso.semInternet }
    func encerrado(_ token: String) {}
}
