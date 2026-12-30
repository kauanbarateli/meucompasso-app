import DadosLocais
import Foundation
import ShellKit
import XCTest

/// A API com a credencial do aparelho, em vez do cookie da conta de ensaio.
final class ClienteComAcessoTests: XCTestCase {
    override func setUp() { Servidor.zerar() }

    private func cliente(_ portador: PortadorDeMentira) throws -> ClienteDaAPI {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        return try XCTUnwrap(
            ClienteDaAPI(
                origem: URL(string: "http://127.0.0.1:3201")!, portador: portador,
                versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
    }

    func testOPedidoLevaOTokenDoAparelhoESemCookie() async throws {
        Servidor.responder(200, Servidor.blocoVazio)

        let resultado = try await cliente(PortadorDeMentira()).consultar("tarefasDeHoje", tela: 1).resultado

        XCTAssertEqual(resultado, .dados(Servidor.dadosDoBlocoVazio))
        let pedido = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertEqual(pedido.cabecalhos["authorization"], "Bearer acesso-1")
        XCTAssertNil(pedido.cabecalhos["cookie"])
        XCTAssertEqual(pedido.cabecalhos["x-app-version"], "0.1.0")
        XCTAssertEqual(pedido.cabecalhos["x-app-contract"], "1")
    }

    func testAChaveColadaVaiUmaVezAoServicoENaoVolta() async throws {
        let conexao = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a21"
        Servidor.responder(
            200,
            #"{"situacao":"conectada","conexao":"\#(conexao)","rotulo":"Ensaio","chave":"pk_1_CHAVESINTETICA000"}"#)
        let chave = PedidoComChave(
            servico: "clickup", chave: "pk_1_CHAVESINTETICA000", permissoes: ["consultar_tarefas"],
            trazer: true)

        let resultado = try await cliente(PortadorDeMentira()).conectarPorChave(chave, tela: 1).resultado

        guard case .dados(let dados) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertFalse(String(decoding: dados, as: UTF8.self).contains(chave.chave))
        XCTAssertEqual(Servidor.pedidos.count, 1)
        let pedido = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertEqual(pedido.metodo, "POST")
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/conexoes/clickup/chave")
        XCTAssertEqual(pedido.cabecalhos["authorization"], "Bearer acesso-1")
        XCTAssertNil(pedido.cabecalhos["cookie"])
        XCTAssertEqual(
            pedido.objeto,
            ["chave": chave.chave, "permissoes": ["consultar_tarefas"], "trazer": true] as NSDictionary)
        XCTAssertFalse("\(chave)".contains(chave.chave))
        XCTAssertFalse(String(reflecting: chave).contains(chave.chave))
    }

    func testAContaDaTelaSaiSemIrARede() async throws {
        let resultado = try await cliente(PortadorDeMentira()).conta(tela: 1).resultado

        XCTAssertEqual(resultado, .conta("conta-a"))
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    func testSemAcessoNadaSai() async throws {
        let portador = PortadorDeMentira()
        await portador.pausar()
        let cliente = try cliente(portador)

        let conta = await cliente.conta(tela: 1).resultado
        let envio = await cliente.enviar(Data("{}".utf8), tela: 1).resultado

        for resultado in [conta, envio] {
            guard case .falha("sem_sessao", _) = resultado else { return XCTFail("\(resultado)") }
        }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    func testSemRedeNaRenovacaoEFaltaDeRedeENaoFimDoAcesso() async throws {
        let portador = PortadorDeMentira()
        await portador.falhar(.semInternet)

        let resultado = try await cliente(portador).consultar("tarefasDeHoje", tela: 1).resultado

        guard case .falha("sem_internet", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    /// É a resposta que faz a cópia local ser apagada: ela precisa dizer de qual conta.
    func testContaExcluidaNaRenovacaoChegaComAContaDela() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        await portador.falhar(.contaExcluida)

        let resultado = await cliente.consultar("tarefasDeHoje", tela: 1).resultado
        let conta = await cliente.contaDaJanela(1)

        guard case .falha("conta_excluida", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertEqual(conta, "conta-a")
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    func testContaSuspensaNaRenovacaoNaoViraFaltaDeResposta() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        await portador.falhar(.contaSuspensa)

        let resultado = await cliente.consultar("tarefasDeHoje", tela: 1).resultado

        guard case .falha("conta_suspensa", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    func testSoGetAdotaARenovacaoQueDevolveSemRedeNaPrimeiraFalha() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        await portador.falhar(.semInternet)

        _ = await cliente.consultar("tarefasDeHoje", tela: 1)
        _ = await cliente.enviar(Data("{}".utf8), tela: 1)
        _ = await cliente.receberCopia(PedidoDeCopia(cursor: nil, titular: "conta-a"), tela: 1)

        let credenciaisParaLeitura = await portador.credenciaisParaLeitura
        XCTAssertEqual(credenciaisParaLeitura, 1)
    }

    func testTokenRecusadoRenovaERepeteUmaVez() async throws {
        Servidor.semSessao()
        Servidor.responder(200, Servidor.reciboAplicado)
        let portador = PortadorDeMentira()

        let resultado = try await cliente(portador).enviar(Data("{}".utf8), tela: 1).resultado

        XCTAssertEqual(resultado, .recibo(Servidor.dadosDoRecibo))
        XCTAssertEqual(
            Servidor.pedidos.map { $0.cabecalhos["authorization"] }, ["Bearer acesso-1", "Bearer acesso-2"])
        let encerrados = await portador.encerrados
        XCTAssertEqual(encerrados, [])
    }

    func testRecusaRealDaLeituraPrevaleceSeARedeCaiNaRenovacao() async throws {
        Servidor.semSessao()
        let portador = PortadorDeMentira(semRedeAoRenovarLeitura: true)

        let resultado = try await cliente(portador).consultar("tarefasDeHoje", tela: 1).resultado

        guard case .falha("sem_sessao", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    func testRecusadoTambemOTokenNovoOAcessoAcabou() async throws {
        Servidor.semSessao()
        Servidor.semSessao()
        let portador = PortadorDeMentira()

        let resultado = try await cliente(portador).consultar("tarefasDeHoje", tela: 1).resultado

        guard case .falha("sem_sessao", _) = resultado else { return XCTFail("\(resultado)") }
        let encerrados = await portador.encerrados
        XCTAssertEqual(encerrados, ["acesso-2"])
        XCTAssertEqual(Servidor.pedidos.count, 2)
    }

    func testTelaDeUmaContaNaoPedeComATokenDeOutra() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        await portador.trocarConta("conta-b")

        let envio = await cliente.enviar(Data("{}".utf8), tela: 1).resultado

        guard case .falha("sem_sessao", _) = envio else { return XCTFail("\(envio)") }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
        let nova = await cliente.conta(tela: 2).resultado
        XCTAssertEqual(nova, .conta("conta-b"))
    }

    /// Cada caminho envia um identificador alheio pela conta A. O simulador segura uma resposta
    /// válida enquanto a credencial passa a B: a resposta antiga não pode chegar à tela.
    func testConsultaEnvioEPrivadaEmVooNaoChegamDepoisDaTrocaDeConta() async throws {
        let idDeB = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14"
        for tipo in ["consultar", "enviar", "privada", "preverExtrato"] {
            Servidor.zerar()
            let portador = PortadorDeMentira()
            let cliente = try cliente(portador)
            _ = await cliente.conta(tela: 1)
            let corpo: String
            switch tipo {
            case "consultar": corpo = #"{"data":null}"#
            case "enviar": corpo = Servidor.reciboAplicado
            case "preverExtrato": corpo = #"{"data":{"oculto":false,"versaoDaPreferencia":1,"codificacao":"utf-8","separador":null,"linhas":[]}}"#
            default: corpo = #"{"data":{"bloqueado":true}}"#
            }
            let retida = Servidor.prender(200, corpo)
            let pedido = Task {
                switch tipo {
                case "consultar":
                    return await cliente.consultar("detalheDaTarefa", parametros: ["id": idDeB], tela: 1).resultado
                case "enviar":
                    return await cliente.enviar(Data(#"{"entity_id":"\#(idDeB)","command":"editarTarefa"}"#.utf8), tela: 1).resultado
                case "preverExtrato":
                    return await cliente.preverExtrato(Data(#"{"account_id":"\#(idDeB)"}"#.utf8), tela: 1).resultado
                default:
                    return await cliente.privada("bloquearCofre", entrada: Data(#"{"id":"\#(idDeB)"}"#.utf8), tela: 1).resultado
                }
            }
            await retida.chegou()
            XCTAssertEqual(Servidor.pedidos.count, 1, tipo)
            let enviado = try XCTUnwrap(Servidor.pedidos.first)
            XCTAssertEqual(enviado.cabecalhos["authorization"], "Bearer acesso-1", tipo)
            XCTAssertTrue(enviado.url.contains(idDeB) || enviado.corpo.contains(idDeB), tipo)
            await portador.trocarConta("conta-b")
            retida.soltar()
            let resultado = await pedido.value
            guard case .falha("sem_sessao", _) = resultado else {
                XCTFail("\(tipo): resposta da conta anterior chegou: \(resultado)")
                continue
            }
            XCTAssertEqual(Servidor.pedidos.count, 1, tipo)
        }
    }

    func testOPedidoDaFilaDeUmaContaNaoSaiComOAcessoDeOutra() async throws {
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        await portador.trocarConta("conta-b")

        // Tela ainda sem conta: quem diz de quem é o pedido é a fila.
        let envio = await cliente.enviar(Data("{}".utf8), tela: 1, daFila: "conta-a").resultado

        guard case .falha("sem_sessao", _) = envio else { return XCTFail("\(envio)") }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
        Servidor.responder(200, Servidor.blocoVazio)
        _ = await cliente.enviar(Data("{}".utf8), tela: 1, daFila: "conta-b")
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    func testRespostaQueRepeteOTokenNaoChegaAPagina() async throws {
        Servidor.responder(200, Servidor.tarefaComTitulo("Bearer acesso-1"))
        Servidor.responder(400, #"{"error":{"code":"invalido","message":"token acesso-1 recusado"}}"#)
        let cliente = try cliente(PortadorDeMentira())

        let sucesso = await cliente.consultar("tarefasDeHoje", tela: 1).resultado
        let erro = await cliente.consultar("tarefasDeHoje", tela: 1).resultado

        // Num campo do contrato, o token barra a resposta; num erro, o texto nem é lido.
        guard case .falha("sem_resposta", _) = sucesso else { return XCTFail("\(sucesso)") }
        XCTAssertEqual(erro, .falha(codigo: "invalido", mensagem: "Confira os campos e tente de novo."))
    }

    /// Contraprova da revisão: a segunda recusa pausa o acesso antes de a resposta ser filtrada.
    func testErroDepoisDaPausaNaoDevolveOTokenRecusado() async throws {
        Servidor.semSessao()
        Servidor.responder(401, #"{"error":{"code":"sem_sessao","message":"credencial sintética acesso-2 recusada"}}"#)
        let cliente = try cliente(PortadorDeMentira(descartarTokenAoEncerrar: true))

        let resultado = await cliente.consultar("tarefasDeHoje", tela: 1).resultado

        XCTAssertEqual(resultado, .falha(codigo: "sem_sessao", mensagem: "Entre de novo para continuar."))
    }

    func testAceitePendenteChegaComoEsta() async throws {
        Servidor.responder(403, #"{"error":{"code":"aceite_pendente","message":"Há um texto novo para aceitar."}}"#)
        let portador = PortadorDeMentira()

        let resultado = try await cliente(portador).enviar(Data("{}".utf8), tela: 1).resultado

        XCTAssertEqual(resultado, .falha(codigo: "aceite_pendente", mensagem: "Há um texto novo para aceitar."))
        XCTAssertEqual(Servidor.pedidos.count, 1)
        let encerrados = await portador.encerrados
        XCTAssertEqual(encerrados, [])
    }

    func testSoFalaSemCifraComEstaMaquina() {
        XCTAssertNil(
            ClienteDaAPI(
                origem: URL(string: "http://exemplo.invalid")!, portador: PortadorDeMentira(),
                versoes: VersoesDoApp(app: "1", contrato: 1)))
    }
}

/// O acesso de mentira: um token por vez, numerado.
actor PortadorDeMentira: Portador {
    private var numero = 1
    private let descartarTokenAoEncerrar: Bool
    private var contaAtual: String? = "conta-a"
    private var falha: FalhaDeAcesso?
    private(set) var encerrados: [String] = []
    private(set) var credenciaisParaLeitura = 0

    private let semRedeAoRenovarLeitura: Bool

    init(descartarTokenAoEncerrar: Bool = false, semRedeAoRenovarLeitura: Bool = false) {
        self.descartarTokenAoEncerrar = descartarTokenAoEncerrar
        self.semRedeAoRenovarLeitura = semRedeAoRenovarLeitura
    }

    func pausar() { (contaAtual, falha) = (nil, .semSessao) }
    func falhar(_ com: FalhaDeAcesso) { falha = com }
    func trocarConta(_ conta: String) {
        contaAtual = conta
        numero += 1
    }

    func conta() -> String? { contaAtual }

    func credencial() throws -> Credencial {
        if let falha { throw falha }
        guard let contaAtual else { throw FalhaDeAcesso.semSessao }
        return Credencial(token: "acesso-\(numero)", conta: contaAtual)
    }

    func credencialParaLeitura() async throws -> Credencial {
        credenciaisParaLeitura += 1
        return try credencial()
    }

    func recusada(_ token: String) throws -> Credencial {
        if token == "acesso-\(numero)" { numero += 1 }
        return try credencial()
    }

    func recusadaParaLeitura(_ token: String) async throws -> Credencial {
        if semRedeAoRenovarLeitura { throw FalhaDeAcesso.semInternet }
        return try recusada(token)
    }

    func encerrado(_ token: String) {
        encerrados.append(token)
        if descartarTokenAoEncerrar { pausar() }
    }
}
