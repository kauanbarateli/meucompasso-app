import Foundation
import ShellKit
import XCTest

@testable import DadosLocais

/// O que passa do serviço para a página, caso a caso, como em `contracts/ponte-mac/v1`.
final class RespostaDoContratoTests: XCTestCase {
    override func setUp() { Servidor.zerar() }

    private func pastaDoContrato() -> URL {
        var raiz = URL(fileURLWithPath: #filePath)
        // Tests, DadosLocais, Packages, mac, apps: daqui para a raiz do repositório.
        for _ in 0..<6 { raiz.deleteLastPathComponent() }
        return raiz.appendingPathComponent("contracts/ponte-mac/v1")
    }

    private func casos() throws -> [[String: Any]] {
        let arquivo = pastaDoContrato().appendingPathComponent("respostas-do-servico.json")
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
                } else if let privada = caso["privada"] as? String {
                    await cliente.privada(privada, entrada: Data("{}".utf8), tela: 1)
                } else if caso["rota"] as? String == "chave" {
                    await cliente.conectarPorChave(
                        PedidoComChave(
                            servico: "clickup", chave: "pk_1_CHAVESINTETICA000",
                            permissoes: ["consultar_tarefas"]),
                        tela: 1)
                } else if caso["rota"] as? String == "previa_extrato" {
                    await cliente.preverExtrato(Data("{}".utf8), tela: 1)
                } else if caso["rota"] as? String == "pedir" {
                    await cliente.arquivo(.reservar(Data("{}".utf8)), tela: 1)
                } else if caso["rota"] as? String == "finalizar" {
                    await cliente.arquivo(.finalizar(Data("{}".utf8)), tela: 1)
                } else {
                    await cliente.enviar(try operacaoDoCaso(caso), tela: 1)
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

    private func operacaoDoCaso(_ caso: [String: Any]) throws -> Data {
        guard let pedido = caso["pedido"] as? String else { return Data("{}".utf8) }
        let arquivo = pastaDoContrato().appendingPathComponent(pedido)
        let objeto = try XCTUnwrap(try valor(Data(contentsOf: arquivo)) as? [String: Any])
        let operacao = try XCTUnwrap(objeto["operation"] as? [String: Any])
        let comando = try XCTUnwrap(operacao["command"] as? String)
        XCTAssertTrue((caso["comandos"] as? [String])?.contains(comando) == true)
        return try JSONSerialization.data(withJSONObject: operacao)
    }

    private func valor(_ dados: Data) throws -> Any {
        try JSONSerialization.jsonObject(with: dados, options: .fragmentsAllowed)
    }

    func testCapaRecusaFocoForaDoIntervaloOuFracionado() throws {
        let formato = try XCTUnwrap(RespostaDoContrato.consultas["capaDoPainel"])
        let id = "00000000-0000-4000-8000-000000000001"
        for foco: Any in [-1, 10001, 1.5, true] {
            let resposta: [String: Any] = [
                "id": id, "version": 1,
                "cover": ["image_id": NSNull(), "focus_x": foco, "focus_y": 5000],
            ]
            XCTAssertNil(formato.ler(resposta))
        }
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

    func testListaEmAndamentoPreservaAPosicaoPelaPonte() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        Servidor.responder(200, #"{"data":{"tarefas":[{"id":"01990000-0000-7000-8000-000000000021","version":2,"title":"Tarefa sintética","description":"","status":"in_progress","due_on":null,"position":"40000000000000000000000000000000"}]}}"#)
        let resposta = await cliente.consultar("listaDeTarefas", tela: 1)
        guard case .dados(let dados) = resposta.resultado else {
            return XCTFail("A lista deve passar pela ponte")
        }
        let lista = try XCTUnwrap(try valor(dados) as? [String: Any])
        let tarefa = try XCTUnwrap((lista["tarefas"] as? [[String: Any]])?.first)
        XCTAssertEqual(tarefa["status"] as? String, "in_progress")
        XCTAssertEqual(tarefa["position"] as? String, "40000000000000000000000000000000")
    }

    func testConsultaDeForaVaiPorPostComOTermoSoNoCorpo() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        Servidor.responder(200, #"{"data":{"tarefa":null,"esperarSegundos":null,"falhas":[]}}"#)

        _ = await cliente.consultar("procurarNoClickUp", parametros: ["termo": "termo reservado"], tela: 1)
        let pedido = try XCTUnwrap(Servidor.pedidos.last)
        XCTAssertEqual(pedido.metodo, "POST")
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/v1/consultas/procurarNoClickUp")
        XCTAssertEqual(pedido.objeto, ["termo": "termo reservado"] as NSDictionary)

        let enviados = Servidor.pedidos.count
        let fora = await cliente.consultar("consultaDesconhecida", parametros: ["termo": "x"], tela: 1).resultado
        guard case .falha("sem_resposta", _) = fora else { return XCTFail("\(fora)") }
        XCTAssertEqual(Servidor.pedidos.count, enviados)
    }

    func testPesquisaDoGmailEnviaTermoSomenteNoCorpo() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        Servidor.responder(200, #"{"data":{"disponivel":true,"resultados":[]}}"#)
        _ = await cliente.consultar("pesquisarGmail", parametros: ["texto": "termo reservado"], tela: 1)
        let pedido = try XCTUnwrap(Servidor.pedidos.last)
        XCTAssertEqual(pedido.metodo, "POST")
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/v1/consultas/pesquisarGmail")
        XCTAssertEqual(pedido.objeto, ["texto": "termo reservado"] as NSDictionary)
    }

    func testConsultaDeForaSemRedeDizQueFaltaInternet() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            origem: URL(string: "http://127.0.0.1:3201")!, portador: PortadorDeMentira(),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        Servidor.falhar(.notConnectedToInternet)

        let resultado = await cliente.consultar("procurarNoClickUp", parametros: ["termo": "etapa"], tela: 1).resultado

        guard case .falha("sem_internet", _) = resultado else { return XCTFail("\(resultado)") }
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
