import DadosLocais
import Foundation
import ShellKit
import XCTest

/// O que passa do serviço para a página, caso a caso, como em `contracts/ponte-mac/v1`.
final class RespostaDoContratoTests: XCTestCase {
    override func setUp() { Servidor.zerar() }

    private func casos() throws -> [[String: Any]] {
        var raiz = URL(fileURLWithPath: #filePath)
        // Tests, DadosLocais, Packages, mac, apps: daqui para a raiz do repositório.
        for _ in 0..<6 { raiz.deleteLastPathComponent() }
        let arquivo = raiz.appendingPathComponent("contracts/ponte-mac/v1/respostas-do-servico.json")
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: arquivo)) as? [[String: Any]])
    }

    func testCadaRespostaPassaPeloContrato() async throws {
        let casos = try casos()
        XCTAssertGreaterThan(casos.count, 10)
        for caso in casos {
            Servidor.zerar()
            let nome = try XCTUnwrap(caso["caso"] as? String)
            let corpo = try JSONSerialization.data(withJSONObject: try XCTUnwrap(caso["servico"]))
            Servidor.responder(try XCTUnwrap(caso["status"] as? Int), String(decoding: corpo, as: UTF8.self))
            let sessao = URLSessionConfiguration.ephemeral
            sessao.protocolClasses = [Servidor.self]
            let cliente = try XCTUnwrap(
                ClienteDaAPI(
                    origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
                    versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))

            let resposta =
                if let consulta = caso["consulta"] as? String {
                    await cliente.consultar(consulta, tela: 1)
                } else {
                    await cliente.enviar(Data("{}".utf8), tela: 1)
                }

            let obtido: [String: Any]
            switch resposta.resultado {
            case .falha(let codigo, let mensagem): obtido = ["codigo": codigo, "mensagem": mensagem]
            case .dados(let dados): obtido = ["dados": try valor(dados)]
            case .recibo(let dados): obtido = ["recibo": try valor(dados)]
            case .conta, .falhaDoPedido: obtido = [:]
            }
            XCTAssertEqual(obtido as NSDictionary, try XCTUnwrap(caso["pagina"] as? NSDictionary), nome)
        }
    }

    private func valor(_ dados: Data) throws -> Any {
        try JSONSerialization.jsonObject(with: dados, options: .fragmentsAllowed)
    }

    func testListaFiltradaPreservaSituacaoHoraEConclusao() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        Servidor.responder(200, #"{"data":{"tarefas":[{"id":"01990000-0000-7000-8000-000000000021","version":2,"title":"Tarefa sintética","description":"Descrição","status":"paused","due_on":"2026-03-17","due_time":"08:30","completed_at":null}]}}"#)
        let resposta = await cliente.consultar("listaDeTarefas", parametros: ["status": "paused"], tela: 1)
        guard case .dados(let dados) = resposta.resultado else {
            return XCTFail("O filtro de pausa deve trazer a tarefa")
        }
        let lista = try XCTUnwrap(try valor(dados) as? [String: Any])
        let tarefa = try XCTUnwrap((lista["tarefas"] as? [[String: Any]])?.first)
        XCTAssertEqual(tarefa["status"] as? String, "paused")
        XCTAssertEqual(tarefa["due_time"] as? String, "08:30")
        XCTAssertTrue(tarefa["completed_at"] is NSNull)
    }

    func testConsultaForaDoContratoNaoSaiDoMac() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let cliente = try XCTUnwrap(
            ClienteDaAPI(
                origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
                versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))

        let resultado = await cliente.consultar("consultaDesconhecida", tela: 1).resultado

        guard case .falha("sem_resposta", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }
}
