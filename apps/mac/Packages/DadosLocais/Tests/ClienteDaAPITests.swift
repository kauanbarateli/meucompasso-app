import DadosLocais
import Foundation
import ShellKit
import XCTest

final class ClienteDaAPITests: XCTestCase {
    private let configuracao = ConfiguracaoDoServico(
        endereco: URL(string: "http://127.0.0.1:3201")!, email: "ensaio@exemplo.invalid", senha: "sintetica")

    override func setUp() { Servidor.zerar() }

    private func cliente(_ configuracao: ConfiguracaoDoServico? = nil) throws -> ClienteDaAPI {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        return try XCTUnwrap(
            ClienteDaAPI(
                configuracao: configuracao ?? self.configuracao,
                versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
    }

    func testConsultaLevaAsDuasVersoesEDevolveOsDados() async throws {
        Servidor.responder(200, Servidor.blocoVazio)

        let resultado = try await cliente().consultar("tarefasDeHoje", tela: 1).resultado

        XCTAssertEqual(resultado, .dados(Servidor.dadosDoBlocoVazio))
        let pedido = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/v1/consultas/tarefasDeHoje")
        XCTAssertEqual(pedido.metodo, "GET")
        XCTAssertEqual(pedido.cabecalhos["x-app-version"], "0.1.0")
        XCTAssertEqual(pedido.cabecalhos["x-app-contract"], "1")
    }

    func testOLoteVaiNumPedidoSoECadaRespostaPassaPeloSeuFormato() async throws {
        let bloco = String(decoding: Servidor.dadosDoBlocoVazio, as: UTF8.self)
        Servidor.responder(
            200,
            #"{"data":[{"data":\#(bloco)},{"error":{"code":"sem_permissao","message":"texto do serviço"}},{"data":{"segredo":"x"}}]}"#)

        let respostas = try await cliente().consultarEmLote(
            [
                ConsultaDaPonte("tarefasDeHoje"),
                ConsultaDaPonte("listaDeTarefas", parametros: ["status": "open"]),
                ConsultaDaPonte("tarefasDeHoje"),
            ], tela: 1)

        XCTAssertEqual(Servidor.pedidos.count, 1)
        let pedido = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertEqual(pedido.metodo, "POST")
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/v1/lote-de-consultas")
        XCTAssertEqual(
            pedido.objeto,
            [
                "consultas": [
                    ["nome": "tarefasDeHoje"],
                    ["nome": "listaDeTarefas", "params": ["status": "open"]],
                    ["nome": "tarefasDeHoje"],
                ]
            ])
        XCTAssertEqual(respostas.count, 3)
        XCTAssertEqual(respostas[0].resultado, .dados(Servidor.dadosDoBlocoVazio))
        guard case .falha("sem_permissao", let frase) = respostas[1].resultado else {
            return XCTFail("esperava a recusa da segunda")
        }
        XCTAssertNotEqual(frase, "texto do serviço")
        // Fora do formato da consulta, nada chega à página.
        if case .dados(let dados) = respostas[2].resultado {
            XCTAssertFalse(String(decoding: dados, as: UTF8.self).contains("segredo"))
        }
    }

    func testEnvioMandaOEnvelopeComAOrigemEDevolveORecibo() async throws {
        Servidor.responder(200, Servidor.reciboAplicado)

        let resultado = try await cliente().enviar(Data(#"{"command":"criarTarefa"}"#.utf8), tela: 1).resultado

        XCTAssertEqual(resultado, .recibo(Servidor.dadosDoRecibo))
        let pedido = try XCTUnwrap(Servidor.pedidos.first)
        XCTAssertEqual(pedido.metodo, "POST")
        XCTAssertEqual(pedido.url, "http://127.0.0.1:3201/api/v1/comandos")
        XCTAssertEqual(pedido.cabecalhos["origin"], "http://127.0.0.1:3201")
        XCTAssertEqual(pedido.cabecalhos["content-type"], "application/json")
        XCTAssertEqual(pedido.cabecalhos["x-app-command"], "criarTarefa")
        XCTAssertEqual(pedido.corpo, #"{"command":"criarTarefa"}"#)
    }

    func testSemSessaoEntraComAContaDeEnsaioERepete() async throws {
        Servidor.responder(401, #"{"error":{"code":"sem_sessao","message":"Entre de novo para continuar."}}"#)
        Servidor.entrar("conta-a")
        Servidor.responder(200, Servidor.blocoVazio)

        let resultado = try await cliente().consultar("tarefasDeHoje", tela: 1).resultado

        XCTAssertEqual(resultado, .dados(Servidor.dadosDoBlocoVazio))
        XCTAssertEqual(
            Servidor.pedidos.map { String($0.url.dropFirst("http://127.0.0.1:3201".count)) },
            ["/api/v1/consultas/tarefasDeHoje", "/api/entrar", "/api/v1/consultas/tarefasDeHoje"])
        let entrada = Servidor.pedidos[1]
        XCTAssertEqual(entrada.cabecalhos["origin"], "http://127.0.0.1:3201")
        XCTAssertEqual(entrada.cabecalhos["x-app-version"], "0.1.0")
        XCTAssertEqual(
            entrada.objeto, ["email": "ensaio@exemplo.invalid", "senha": "sintetica"] as NSDictionary)
    }

    func testEntradaRecusadaNaoViraLaco() async throws {
        for _ in 0..<2 {
            Servidor.responder(401, #"{"error":{"code":"sem_sessao","message":"Não foi possível entrar."}}"#)
        }

        let resultado = try await cliente().consultar("tarefasDeHoje", tela: 1).resultado

        // A frase é a do app: nenhum texto do serviço segue.
        XCTAssertEqual(resultado, .falha(codigo: "sem_sessao", mensagem: "Entre de novo para continuar."))
        XCTAssertEqual(Servidor.pedidos.count, 2)
    }

    func testTodoPedidoComSessaoDizAContaDaTela() async throws {
        Servidor.semSessao()
        Servidor.entrar("conta-a")
        Servidor.responder(200, Servidor.blocoVazio)
        Servidor.responder(200, #"{"receipt":{}}"#)
        let cliente = try cliente()

        _ = await cliente.consultar("tarefasDeHoje", tela: 1).resultado
        _ = await cliente.enviar(Data("{}".utf8), tela: 1).resultado

        // Sem sessão não há conta a dizer, e a entrada não a leva.
        XCTAssertEqual(
            Servidor.pedidos.map { $0.cabecalhos["x-app-account"] }, [nil, nil, "conta-a", "conta-a"])
    }

    func testEntradaComOutraContaNaoServeATelaDaAnterior() async throws {
        Servidor.semSessao()
        Servidor.entrar("conta-a")
        Servidor.responder(200, Servidor.bloco(abertas: 1))
        // A sessão cai, e as mesmas credenciais passam a ser de outra conta.
        Servidor.semSessao()
        Servidor.entrar("conta-b")
        let cliente = try cliente()

        _ = await cliente.consultar("tarefasDeHoje", tela: 1).resultado
        let envio = await cliente.enviar(Data("{}".utf8), tela: 1).resultado

        guard case .falha("sem_sessao", _) = envio else { return XCTFail("\(envio)") }
        XCTAssertEqual(Servidor.pedidos.count, 5, "o envio da tela da conta a não é repetido na conta b")
        XCTAssertEqual(Servidor.pedidos[3].cabecalhos["x-app-account"], "conta-a")

        // Outro pedido da mesma tela continua dizendo a conta dela, e o serviço recusa.
        Servidor.semSessao()
        Servidor.entrar("conta-b")
        let consulta = await cliente.consultar("tarefasDeHoje", tela: 1).resultado
        guard case .falha("sem_sessao", _) = consulta else { return XCTFail("\(consulta)") }
        XCTAssertEqual(Servidor.pedidos[5].cabecalhos["x-app-account"], "conta-a")

        // A tela nova é da conta b.
        Servidor.responder(200, Servidor.bloco(abertas: 2))
        let nova = await cliente.consultar("tarefasDeHoje", tela: 2).resultado
        XCTAssertEqual(nova, .dados(Servidor.dadosDoBloco(abertas: 2)))
        XCTAssertEqual(Servidor.pedidos.last?.cabecalhos["x-app-account"], "conta-b")
    }

    /// Duas consultas da mesma tela, com a conta trocada no meio: a resposta da primeira chega
    /// depois de a tela já ter a da outra conta.
    func testRespostaDaContaAnteriorNaoChegaDepoisDaNova() async throws {
        Servidor.semSessao()
        Servidor.entrar("conta-a")
        Servidor.responder(200, Servidor.blocoVazio)
        let cliente = try cliente()
        _ = await cliente.consultar("tarefasDeHoje", tela: 1).resultado

        // A tela nova não sabe de conta nenhuma. A primeira consulta dela nasce na conta a.
        let presa = Servidor.prender(200, Servidor.bloco(abertas: 1))
        Servidor.semSessao()
        Servidor.entrar("conta-b")
        Servidor.responder(200, Servidor.bloco(abertas: 2))
        let lenta = Task { await cliente.consultar("tarefasDeHoje", tela: 2).resultado }
        await presa.chegou()
        let rapida = await cliente.consultar("tarefasDeHoje", tela: 2).resultado
        XCTAssertEqual(rapida, .dados(Servidor.dadosDoBloco(abertas: 2)))
        presa.soltar()

        let atrasada = await lenta.value
        guard case .falha("sem_sessao", _) = atrasada else { return XCTFail("\(atrasada)") }
    }

    /// O mesmo na ordem contrária: quem chega primeiro decide a conta da tela.
    func testDuasContasNaoChegamAMesmaTela() async throws {
        Servidor.semSessao()
        Servidor.entrar("conta-a")
        Servidor.responder(200, Servidor.blocoVazio)
        let cliente = try cliente()
        _ = await cliente.consultar("tarefasDeHoje", tela: 1).resultado

        let primeira = Servidor.prender(200, Servidor.bloco(abertas: 1))
        Servidor.semSessao()
        Servidor.entrar("conta-b")
        let segunda = Servidor.prender(200, Servidor.bloco(abertas: 2))
        let a = Task { await cliente.consultar("tarefasDeHoje", tela: 2).resultado }
        await primeira.chegou()
        let b = Task { await cliente.consultar("tarefasDeHoje", tela: 2).resultado }
        await segunda.chegou()
        // A sessão já é da conta b quando a resposta da conta a chega.
        primeira.soltar()
        let daA = await a.value
        segunda.soltar()
        let daB = await b.value

        guard case .falha("sem_sessao", _) = daA else { return XCTFail("\(daA)") }
        XCTAssertEqual(daB, .dados(Servidor.dadosDoBloco(abertas: 2)))
    }

    func testAContaVemDaSessaoEmUsoEVaiNosPedidosSeguintes() async throws {
        Servidor.entrar("conta-a")
        Servidor.responder(200, Servidor.blocoVazio)
        let cliente = try cliente()

        // Sem sessão ainda, entra antes de dizer. Com ela, responde sem ir à rede.
        let primeira = await cliente.conta(tela: 1).resultado
        let segunda = await cliente.conta(tela: 1).resultado
        _ = await cliente.consultar("tarefasDeHoje", tela: 1)

        XCTAssertEqual(primeira, .conta("conta-a"))
        XCTAssertEqual(segunda, .conta("conta-a"))
        XCTAssertEqual(
            Servidor.pedidos.map { String($0.url.dropFirst("http://127.0.0.1:3201".count)) },
            ["/api/entrar", "/api/v1/consultas/tarefasDeHoje"])
        XCTAssertEqual(Servidor.pedidos[1].cabecalhos["x-app-account"], "conta-a")
    }

    /// Como no P7: a página foi montada para a conta a, e a sessão passou a ser da b.
    func testPaginaMontadaParaAContaAnteriorERecusada() async throws {
        Servidor.entrar("conta-a")
        Servidor.semSessao()
        Servidor.entrar("conta-b")
        let cliente = try cliente()
        _ = await cliente.conta(tela: 1)

        let envio = await cliente.enviar(Data("{}".utf8), tela: 1).resultado
        let conta = await cliente.conta(tela: 1).resultado

        guard case .falha("sem_sessao", _) = envio else { return XCTFail("\(envio)") }
        guard case .falha("sem_sessao", _) = conta else { return XCTFail("\(conta)") }
        XCTAssertEqual(Servidor.pedidos.count, 3, "o envio não é repetido na conta b")
        XCTAssertEqual(Servidor.pedidos[1].cabecalhos["x-app-account"], "conta-a")
        let nova = await cliente.conta(tela: 2).resultado
        XCTAssertEqual(nova, .conta("conta-b"))
    }

    func testContaDeTelaQueJaFoiTrocadaNaoEDita() async throws {
        Servidor.entrar("conta-a")
        let cliente = try cliente()
        _ = await cliente.conta(tela: 2)

        let atrasada = await cliente.conta(tela: 1).resultado

        guard case .falha("sem_sessao", _) = atrasada else { return XCTFail("\(atrasada)") }
    }

    func testSemRedeNaoHaContaADizer() async throws {
        Servidor.falhar(.notConnectedToInternet)

        let resultado = try await cliente().conta(tela: 1).resultado

        guard case .falha("sem_internet", _) = resultado else { return XCTFail("\(resultado)") }
    }

    func testAConsultaLevaOsParametros() async throws {
        Servidor.responder(200, Servidor.blocoVazio)

        _ = try await cliente().consultar(
            "detalheDaTarefa", parametros: ["id": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12"], tela: 1)

        XCTAssertEqual(
            Servidor.pedidos.first?.url,
            "http://127.0.0.1:3201/api/v1/consultas/detalheDaTarefa?id=0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12")
    }

    func testPedidoDeTelaQueJaFoiTrocadaNaoSai() async throws {
        Servidor.responder(200, Servidor.blocoVazio)
        let cliente = try cliente()

        _ = await cliente.consultar("tarefasDeHoje", tela: 2).resultado
        let atrasado = await cliente.enviar(Data("{}".utf8), tela: 1).resultado

        guard case .falha("sem_sessao", _) = atrasado else { return XCTFail("\(atrasado)") }
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    func testEntradaQueNaoDizAContaNaoVale() async throws {
        Servidor.semSessao()
        Servidor.responder(200, #"{"data":{"ok":true}}"#)

        let resultado = try await cliente().consultar("tarefasDeHoje", tela: 1).resultado

        guard case .falha("sem_resposta", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertEqual(Servidor.pedidos.count, 2)
    }

    func testAHoraDoServicoAcompanhaCadaResposta() async throws {
        Servidor.responder(200, Servidor.blocoVazio, ["Date": "Sat, 26 Dec 2026 03:04:05 GMT"])
        Servidor.responder(404, #"{"error":{"code":"nao_encontrado","message":"Não há."}}"#,
            ["Date": "Sat, 26 Dec 2026 03:04:06 GMT"])
        Servidor.responder(200, Servidor.blocoVazio)
        let cliente = try cliente()

        var horas: [String?] = []
        for _ in 0..<3 { horas.append(await cliente.consultar("tarefasDeHoje", tela: 1).hora) }

        XCTAssertEqual(horas, ["2026-12-26T03:04:05Z", "2026-12-26T03:04:06Z", nil])
    }

    func testVersaoAntigaParaOEnvio() async throws {
        Servidor.responder(426, #"{"error":{"code":"app_desatualizado","message":"Atualize o app para continuar."}}"#)
        let cliente = try cliente()
        let esperado = ResultadoDoServico.falha(
            codigo: "app_desatualizado", mensagem: "Atualize o app para continuar.")

        let primeiro = await cliente.enviar(Data("{}".utf8), tela: 1).resultado
        let segundo = await cliente.enviar(Data("{}".utf8), tela: 1).resultado

        XCTAssertEqual(primeiro, esperado)
        XCTAssertEqual(segundo, esperado)
        XCTAssertEqual(Servidor.pedidos.count, 1, "o segundo envio não sai do Mac")
    }

    func testSemAlcancarOServicoESemInternet() async throws {
        for erro in [URLError.notConnectedToInternet, .cannotConnectToHost, .networkConnectionLost] {
            Servidor.falhar(erro)
            let resultado = try await cliente().consultar("tarefasDeHoje", tela: 1).resultado
            guard case .falha("sem_internet", _) = resultado else { return XCTFail("\(erro): \(resultado)") }
        }
    }

    /// O que o macOS devolve quando um filtro ou isolamento barra a rede só deste app.
    func testRedeBarradaParaOAppESemInternet() async throws {
        Servidor.falhar(NSError(domain: NSPOSIXErrorDomain, code: Int(EPERM)))
        let resultado = try await cliente().consultar("tarefasDeHoje", tela: 1).resultado
        guard case .falha("sem_internet", _) = resultado else { return XCTFail("\(resultado)") }
    }

    func testDemoraOuRespostaIlegivelESemResposta() async throws {
        Servidor.falhar(.timedOut)
        Servidor.responder(502, "<html>")
        Servidor.responder(200, #"{"request_id":"r"}"#)
        let cliente = try cliente()
        for _ in 0..<3 {
            let resultado = await cliente.consultar("tarefasDeHoje", tela: 1).resultado
            guard case .falha("sem_resposta", _) = resultado else { return XCTFail("\(resultado)") }
        }
    }

    func testNaoSegueRedirecionamento() async throws {
        Servidor.redirecionar("http://exemplo.invalid/roubo")
        let resultado = try await cliente().enviar(Data("{}".utf8), tela: 1).resultado
        guard case .falha("sem_resposta", _) = resultado else { return XCTFail("\(resultado)") }
        XCTAssertEqual(Servidor.pedidos.count, 1)
    }

    func testSoFalaSemCifraComEstaMaquina() {
        for endereco in ["http://exemplo.invalid", "ftp://127.0.0.1", "http://127.0.0.1.exemplo.invalid"] {
            let outra = ConfiguracaoDoServico(endereco: URL(string: endereco)!, email: "a", senha: "b")
            XCTAssertNil(
                ClienteDaAPI(configuracao: outra, versoes: VersoesDoApp(app: "1", contrato: 1)), endereco)
        }
    }
}

/// O serviço de mentira: responde em ordem o que cada teste programou.
final class Servidor: URLProtocol, @unchecked Sendable {
    struct Pedido {
        let url: String
        let metodo: String
        let cabecalhos: [String: String]
        let corpo: String
        var objeto: NSDictionary? { try? JSONSerialization.jsonObject(with: Data(corpo.utf8)) as? NSDictionary }
    }
    private enum Passo {
        case resposta(Int, String, [String: String])
        case falha(any Error)
        case redirecionar(String)
        case presa(Int, String, Retida)
        case falhaPresa(URLError, Retida)
        case bytes(Int, Data, String, Retida?)
    }
    /// Uma resposta que o teste segura, para outra passar na frente.
    final class Retida: @unchecked Sendable {
        private let porta = NSLock()
        private var entregar: (() -> Void)?
        private var solta = false

        fileprivate func guardar(_ entregar: @escaping () -> Void) {
            porta.lock()
            let ja = solta
            if !ja { self.entregar = entregar }
            porta.unlock()
            if ja { entregar() }
        }
        private var guardada: Bool {
            porta.lock()
            defer { porta.unlock() }
            return entregar != nil
        }
        /// Espera o pedido sair do app.
        func chegou() async {
            while !guardada { try? await Task.sleep(nanoseconds: 2_000_000) }
        }
        func soltar() {
            porta.lock()
            solta = true
            let agora = entregar
            entregar = nil
            porta.unlock()
            agora?()
        }
    }
    private nonisolated(unsafe) static var passos: [Passo] = []
    nonisolated(unsafe) static var pedidos: [Pedido] = []

    static func zerar() { (passos, pedidos) = ([], []) }
    static func prender(_ status: Int, _ corpo: String) -> Retida {
        let retida = Retida()
        passos.append(.presa(status, corpo, retida))
        return retida
    }
    static func prenderFalha(_ codigo: URLError.Code) -> Retida {
        let retida = Retida()
        passos.append(.falhaPresa(URLError(codigo), retida))
        return retida
    }

    static func responder(_ status: Int, _ corpo: String, _ cabecalhos: [String: String] = [:]) {
        passos.append(.resposta(status, corpo, cabecalhos))
    }
    static func semSessao() {
        responder(401, #"{"error":{"code":"sem_sessao","message":"Entre de novo para continuar."}}"#)
    }
    static func entrar(_ conta: String) { responder(200, #"{"data":{"ok":true,"conta":"\#(conta)"}}"#) }

    // Respostas no formato do contrato, com as chaves na ordem em que o app as escreve.
    static func dadosDoBloco(abertas: Int) -> Data {
        Data(
            #"{"abertas":\#(abertas),"concluidas":0,"fuso":"America/Sao_Paulo","hoje":"2026-12-26","tarefas":[]}"#
                .utf8)
    }
    static func bloco(abertas: Int) -> String {
        #"{"data":\#(String(decoding: dadosDoBloco(abertas: abertas), as: UTF8.self))}"#
    }
    static var blocoVazio: String { bloco(abertas: 0) }
    static var dadosDoBlocoVazio: Data { dadosDoBloco(abertas: 0) }
    static let dadosDoRecibo = Data(
        #"{"change_number":7,"code":null,"conflicts":[],"contract":"sync/v1","entity_id":"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14","last_change":null,"message":null,"operation_id":"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a15","recorded_at":"2026-12-26T13:04:05.000Z","result":"applied","version":2}"#
            .utf8)
    static var reciboAplicado: String { #"{"receipt":\#(String(decoding: dadosDoRecibo, as: UTF8.self))}"# }
    static func tarefaComTitulo(_ titulo: String) -> String {
        #"{"data":{"abertas":1,"concluidas":0,"fuso":"America/Sao_Paulo","hoje":"2026-12-26","tarefas":[{"atrasada":false,"completed_at":null,"description":"","due_on":null,"id":"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14","status":"open","title":"\#(titulo)","version":1}]}}"#
    }
    /// Resposta que não é JSON, como a da capa. Com `retida`, o teste segura a entrega.
    static func responderBytes(_ status: Int, _ dados: Data, _ tipo: String, retida: Retida? = nil) {
        passos.append(.bytes(status, dados, tipo, retida))
    }
    static func falhar(_ erro: URLError.Code) { passos.append(.falha(URLError(erro))) }
    static func falhar(_ erro: NSError) { passos.append(.falha(erro)) }
    static func redirecionar(_ destino: String) { passos.append(.redirecionar(destino)) }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var cabecalhos: [String: String] = [:]
        for (nome, valor) in request.allHTTPHeaderFields ?? [:] { cabecalhos[nome.lowercased()] = valor }
        var corpo = Data()
        if let fluxo = request.httpBodyStream {
            fluxo.open()
            var pedaco = [UInt8](repeating: 0, count: 4096)
            while case let lidos = fluxo.read(&pedaco, maxLength: pedaco.count), lidos > 0 {
                corpo.append(contentsOf: pedaco[0..<lidos])
            }
            fluxo.close()
        }
        Self.pedidos.append(
            Pedido(
                url: request.url!.absoluteString, metodo: request.httpMethod ?? "",
                cabecalhos: cabecalhos, corpo: String(decoding: corpo, as: UTF8.self)))

        switch Self.passos.isEmpty ? .falha(URLError(.unknown)) : Self.passos.removeFirst() {
        case .falha(let erro):
            client?.urlProtocol(self, didFailWithError: erro)
        case .redirecionar(let destino):
            let resposta = HTTPURLResponse(
                url: request.url!, statusCode: 302, httpVersion: nil, headerFields: ["Location": destino])!
            client?.urlProtocol(
                self, wasRedirectedTo: URLRequest(url: URL(string: destino)!), redirectResponse: resposta)
            client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        case .resposta(let status, let texto, let extras):
            entregar(status, texto, extras)
        case .presa(let status, let texto, let retida):
            segurar(retida) { [self] in entregar(status, texto, [:]) }
        case .falhaPresa(let erro, let retida):
            segurar(retida) { [self] in client?.urlProtocol(self, didFailWithError: erro) }
        case .bytes(let status, let dados, let tipo, let retida):
            if let retida {
                segurar(retida) { [self] in entregar(status, dados, ["Content-Type": tipo]) }
            } else {
                entregar(status, dados, ["Content-Type": tipo])
            }
        }
    }

    private func segurar(_ retida: Retida, entregar: @escaping @Sendable () -> Void) {
        // Quem solta é o teste, de outra linha: a entrega volta para a desta carga.
        let linha = RunLoop.current
        retida.guardar {
            linha.perform(entregar)
            CFRunLoopWakeUp(linha.getCFRunLoop())
        }
    }

    private func entregar(_ status: Int, _ texto: String, _ extras: [String: String]) {
        entregar(status, Data(texto.utf8), extras.merging(["Content-Type": "application/json"]) { $1 })
    }

    private func entregar(_ status: Int, _ dados: Data, _ cabecalhos: [String: String]) {
        let resposta = HTTPURLResponse(
            url: request.url!, statusCode: status, httpVersion: nil, headerFields: cabecalhos)!
        client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: dados)
        client?.urlProtocolDidFinishLoading(self)
    }
}
