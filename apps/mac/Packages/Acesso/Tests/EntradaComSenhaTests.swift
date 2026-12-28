@testable import Acesso
import Foundation
import ShellKit
import XCTest

/// Entrar e criar conta de dentro do app (ADR 0141), contra o serviço de mentira.
final class EntradaComSenhaTests: XCTestCase {
    private static let senha = "senha sintetica que nao se guarda"
    private var cofre = CofreNaMemoria()
    private var navegador = Navegador()
    private var relogio = Relogio()

    override func setUp() {
        Emissor.zerar()
        (cofre, navegador, relogio) = (CofreNaMemoria(), Navegador(), Relogio())
    }

    private func acesso() -> Acesso {
        let rede = URLSessionConfiguration.ephemeral
        rede.protocolClasses = [Emissor.self]
        let (navegador, relogio) = (navegador, relogio)
        return Acesso(
            origem: URL(string: "https://servico.exemplo.invalid")!,
            aparelho: Aparelho(nome: "Mac de ensaio", versao: "0.1.0", contrato: 7), cofre: cofre,
            agora: { relogio.agora }, rede: rede, abrir: { navegador.abrir($0) },
            voltou: { navegador.voltou() })
    }

    private var pedido: PedidoComSenha {
        PedidoComSenha(email: "pessoa@exemplo.invalid", senha: Self.senha)
    }
    private var doAplicativo: [Emissor.DoAplicativo] { Emissor.mudar { $0.doAplicativo } }

    private func recusar(_ status: Int, _ corpo: String) {
        Emissor.mudar { $0.recusaDoAplicativo = (status, corpo) }
    }

    private func recusa(_ fim: FimDaEntrada, file: StaticString = #filePath, line: UInt = #line)
        -> RecusaDaEntrada?
    {
        guard case .recusa(let recusa) = fim else {
            XCTFail("esperava recusa, veio \(fim)", file: file, line: line)
            return nil
        }
        return recusa
    }

    func testEntrarComSenhaDeixaOAcessoGuardadoSemAbrirONavegador() async throws {
        let acesso = acesso()

        let fim = await acesso.entrarComSenha(pedido)

        XCTAssertEqual(fim, .acesso(SituacaoDoAcesso(.conectado)))
        let conta = await acesso.conta()
        XCTAssertEqual(conta, "conta-a")
        XCTAssertTrue(navegador.pedidos.isEmpty)
        let feito = try XCTUnwrap(doAplicativo.first)
        XCTAssertEqual(feito.caminho, "/api/aplicativo/entrar")
        XCTAssertEqual(feito.metodo, "POST")
        XCTAssertEqual(Set(feito.campos.keys), ["email", "senha", "code_challenge", "fuso"])
        XCTAssertEqual(feito.cabecalhos["x-app-version"], "0.1.0")
        XCTAssertEqual(feito.cabecalhos["x-app-contract"], "7")
        for proibido in ["origin", "cookie", "authorization"] {
            XCTAssertNil(feito.cabecalhos[proibido], proibido)
        }
        let troca = try XCTUnwrap(Emissor.pedidos.first)
        XCTAssertEqual(troca["redirect_uri"], "http://127.0.0.1:49152/retorno")
        XCTAssertEqual(troca["client_id"], "app-mac")
        XCTAssertEqual(troca["installation_id"]?.count, 43)
    }

    func testCriarContaUsaARotaDeCadastroELevaOAceiteEOFusoEscolhido() async throws {
        let fim = await acesso().entrarComSenha(PedidoComSenha(
            nome: "Pessoa de Ensaio", email: "pessoa@exemplo.invalid", senha: Self.senha,
            aceite: ["termos": 2], desafio: DesafioRespondido(token: "t", resposta: "sete"),
            fuso: "America/Manaus"))

        XCTAssertEqual(fim, .acesso(SituacaoDoAcesso(.conectado)))
        let feito = try XCTUnwrap(doAplicativo.first)
        XCTAssertEqual(feito.caminho, "/api/aplicativo/criar-conta")
        XCTAssertEqual(feito.campos["nome"] as? String, "Pessoa de Ensaio")
        XCTAssertEqual(feito.campos["fuso"] as? String, "America/Manaus")
        XCTAssertEqual(feito.campos["aceite"] as? [String: Int], ["termos": 2])
        XCTAssertEqual(feito.campos["desafio"] as? [String: String], ["token": "t", "resposta": "sete"])
    }

    func testASenhaNaoFicaNoChaveiroNemSaiQuandoOPedidoEImpresso() async {
        _ = await acesso().entrarComSenha(pedido)

        XCTAssertFalse(cofre.texto.contains(Self.senha))
        var despejo = ""
        dump(pedido, to: &despejo)
        for escrito in ["\(pedido)", String(reflecting: pedido), despejo] {
            XCTAssertFalse(escrito.contains(Self.senha), escrito)
        }
    }

    func testARecusaChegaComAFraseDoServicoEOQueATelaPrecisa() async throws {
        let acesso = acesso()
        recusar(429, #"{"error":{"code":"desafio_necessario","message":"Resolva.","desafio":{"token":"t","pergunta":"Quanto é 3 + 4?"}}}"#)
        var lida = recusa(await acesso.entrarComSenha(pedido))
        XCTAssertEqual(lida, RecusaDaEntrada(
            codigo: "desafio_necessario", mensagem: "Resolva.",
            desafio: .init(token: "t", pergunta: "Quanto é 3 + 4?")))

        recusar(409, #"{"error":{"code":"aceite","message":"Aceite.","textos":[{"documento":"termos","versao":3}]}}"#)
        lida = recusa(await acesso.entrarComSenha(pedido))
        XCTAssertEqual(lida?.textos, [TextoVigente(documento: "termos", versao: 3)])

        recusar(400, #"{"error":{"code":"invalido","message":"Escreva um e-mail válido.","campo":"email"}}"#)
        lida = recusa(await acesso.entrarComSenha(pedido))
        XCTAssertEqual(lida?.campo, "email")

        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
    }

    func testCodigoForaDaListaEFraseQueRepeteASenhaNaoPassam() async {
        let acesso = acesso()
        recusar(418, #"{"error":{"code":"outro","message":"MARCADOR"}}"#)
        var lida = recusa(await acesso.entrarComSenha(pedido))
        XCTAssertEqual(lida, .indisponivel)

        recusar(401, #"{"error":{"code":"credenciais","message":"Não: \#(Self.senha)"}}"#)
        lida = recusa(await acesso.entrarComSenha(pedido))
        XCTAssertEqual(lida?.mensagem, "E-mail ou senha incorretos.")
    }

    /// Sem cookie, sem cópia e sem seguir redirecionamento: é a mesma conexão da troca do código.
    func testAConexaoNaoGuardaNadaNemSegueDesvio() async throws {
        let emissao = Emissao(origem: URL(string: "https://servico.exemplo.invalid")!, rede: .ephemeral)

        let configurada = emissao.sessao.configuration
        XCTAssertFalse(configurada.httpShouldSetCookies)
        XCTAssertEqual(configurada.httpCookieAcceptPolicy, .never)
        XCTAssertNil(configurada.httpCookieStorage)
        XCTAssertNil(configurada.urlCache)
        let desvio = try XCTUnwrap(emissao.sessao.delegate as? SemDesvio)
        let origem = URL(string: "https://servico.exemplo.invalid/api/aplicativo/entrar")!
        let resposta = try XCTUnwrap(HTTPURLResponse(
            url: origem, statusCode: 307, httpVersion: nil,
            headerFields: ["location": "https://outro.exemplo.invalid/"]))
        let tarefa = emissao.sessao.dataTask(with: origem)
        let seguido = await desvio.urlSession(
            emissao.sessao, task: tarefa, willPerformHTTPRedirection: resposta,
            newRequest: URLRequest(url: URL(string: "https://outro.exemplo.invalid/")!))
        tarefa.cancel()
        XCTAssertNil(seguido)
    }

    func testSemRedeARecusaEDizQueESemInternet() async {
        Emissor.mudar { $0.semRede = true }

        let lida = recusa(await acesso().entrarComSenha(pedido))

        XCTAssertEqual(lida?.codigo, "sem_internet")
    }

    func testRespostaPerdidaNaTrocaDeixaTentarDeNovoComOMesmoAparelho() async throws {
        Emissor.mudar { $0.perderRespostas = 1 }
        let acesso = acesso()

        let primeira = recusa(await acesso.entrarComSenha(pedido))
        XCTAssertEqual(primeira?.codigo, "indisponivel")
        let segunda = await acesso.entrarComSenha(pedido)

        XCTAssertEqual(segunda, .acesso(SituacaoDoAcesso(.conectado)))
        let instalacoes = Emissor.pedidos.compactMap { $0["installation_id"] }
        XCTAssertEqual(instalacoes.count, 2)
        XCTAssertEqual(Set(instalacoes).count, 1)
    }

    func testContaDoParDiferenteDaContaDitaNaoEGuardada() async {
        Emissor.mudar { $0.contaDita = "conta-b" }
        let acesso = acesso()

        let lida = recusa(await acesso.entrarComSenha(pedido))

        XCTAssertEqual(lida?.codigo, "indisponivel")
        let conta = await acesso.contaGuardada()
        XCTAssertNil(conta)
    }

    func testCancelarComOPedidoForaNaoGuardaOQueVoltar() async throws {
        Emissor.mudar { $0.atraso = 0.4 }
        let acesso = acesso()
        let pedido = pedido
        let entrando = Task { await acesso.entrarComSenha(pedido) }
        try await Task.sleep(for: .milliseconds(100))

        _ = await acesso.cancelar()
        let fim = await entrando.value

        XCTAssertEqual(fim, .acesso(SituacaoDoAcesso(.entrada)))
        let conta = await acesso.contaGuardada()
        XCTAssertNil(conta)
    }

    private func esperar(_ condicao: @escaping () -> Bool) async throws {
        for _ in 0..<200 where !condicao() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(condicao())
    }

    func testCancelarInterrompeOPedidoNaRede() async throws {
        Emissor.mudar { $0.segurarOProximo = true }
        let acesso = acesso()
        let pedido = pedido
        let entrando = Task { await acesso.entrarComSenha(pedido) }
        try await esperar { !Emissor.mudar { $0.doAplicativo }.isEmpty }

        _ = await acesso.cancelar()
        let fim = await entrando.value

        XCTAssertEqual(fim, .acesso(SituacaoDoAcesso(.entrada)))
        try await esperar { Emissor.mudar { $0.interrompidos } == 1 }
    }

    /// Só a última tentativa conta: a anterior volta como cancelada, mesmo com a conta já aberta.
    func testATentativaSubstituidaVoltaComoCanceladaENaoComoEntrada() async throws {
        Emissor.mudar { $0.segurarOProximo = true }
        let acesso = acesso()
        let pedido = pedido
        let primeira = Task { await acesso.entrarComSenha(pedido) }
        try await esperar { !Emissor.mudar { $0.doAplicativo }.isEmpty }

        let segunda = await acesso.entrarComSenha(pedido)
        let fim = await primeira.value

        XCTAssertEqual(segunda, .acesso(SituacaoDoAcesso(.conectado)))
        XCTAssertEqual(fim, .acesso(SituacaoDoAcesso(.entrada)))
    }

    /// Com o que estava guardado fechado, vale o que a pessoa digitou: o macOS não é perguntado e a
    /// conta anterior não volta no lugar da que ela pediu.
    func testComOAcessoTrancadoValeAContaDaSenhaDigitada() async throws {
        for nome in [nil, "Pessoa de Ensaio"] as [String?] {
            Emissor.zerar()
            cofre = CofreNaMemoria()
            _ = await acesso().entrarComSenha(pedido)
            cofre.negarLeitura()
            Emissor.mudar { $0.contaDoCodigo = "conta-b" }
            let outro = acesso()
            let antes = await outro.situacao()
            XCTAssertEqual(antes.estado, .trancado)

            let fim = await outro.entrarComSenha(PedidoComSenha(
                nome: nome, email: "outra@exemplo.invalid", senha: Self.senha,
                aceite: nome.map { _ in ["termos": 2] }))

            XCTAssertEqual(fim, .acesso(SituacaoDoAcesso(.conectado)))
            let conta = await outro.conta()
            XCTAssertEqual(conta, "conta-b")
            XCTAssertEqual(cofre.vezesQuePerguntou, 0)
            XCTAssertEqual(
                doAplicativo.last?.caminho,
                nome == nil ? "/api/aplicativo/entrar" : "/api/aplicativo/criar-conta")
        }
    }

    func testAsOpcoesDizemSeDaParaCriarEQuaisTextosValem() async throws {
        let opcoes = await acesso().opcoesDaEntrada()

        XCTAssertEqual(opcoes, .abertas(cadastro: true, textos: [TextoVigente(documento: "termos", versao: 2)]))
        XCTAssertEqual(doAplicativo.first?.metodo, "GET")
        XCTAssertEqual(doAplicativo.first?.cabecalhos["x-app-contract"], "7")
    }

    /// Os mesmos exemplos que a ponte devolve à página: o `data` é o que o serviço manda.
    func testSemOCampoDoEnvioHaEnvioEComEleNaoHa() async throws {
        let textos = [TextoVigente(documento: "termos", versao: 2)]
        for (arquivo, semEnvio) in [
            ("resposta.entrada-do-app.exemplo.json", false),
            ("resposta.entrada-do-app-sem-envio.exemplo.json", true),
        ] {
            let pasta = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
                .appendingPathComponent("../../../../../contracts/ponte-mac/v1").standardized
            let exemplo = try XCTUnwrap(
                JSONSerialization.jsonObject(with: Data(contentsOf: pasta.appendingPathComponent(arquivo)))
                    as? [String: Any])
            var data = try XCTUnwrap(exemplo["data"] as? [String: Any])
            // A leitura só pega o que nomeia: é o que deixa o app anterior aceitar um campo novo.
            data["campo_de_uma_versao_seguinte"] = "x"
            let corpo = try JSONSerialization.data(withJSONObject: data)
            Emissor.mudar { $0.opcoesDaEntrada = corpo }

            let opcoes = await acesso().opcoesDaEntrada()

            XCTAssertEqual(
                opcoes, .abertas(cadastro: true, textos: textos, semEnvio: semEnvio), arquivo)
        }
    }

    func testPedirOLinkDeSenhaNovaNaoMudaOAcesso() async throws {
        let acesso = acesso()

        let aceito = await acesso.recuperarSenha(email: "pessoa@exemplo.invalid", desafio: nil)
        recusar(429, #"{"error":{"code":"limite","message":"Aguarde."}}"#)
        let recusado = await acesso.recuperarSenha(email: "pessoa@exemplo.invalid", desafio: nil)

        XCTAssertNil(aceito)
        XCTAssertEqual(recusado?.codigo, "limite")
        XCTAssertEqual(doAplicativo.first?.caminho, "/api/aplicativo/recuperar-senha")
        XCTAssertEqual(Set(doAplicativo.first?.campos.keys.map { $0 } ?? []), ["email"])
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
    }
}
