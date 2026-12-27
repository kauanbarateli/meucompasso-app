import Acesso
import Foundation
import ShellKit
import XCTest

private actor RespostaEmEspera {
    private var aguardandoChegar: CheckedContinuation<Void, Never>?
    private var aguardandoSoltar: CheckedContinuation<Void, Never>?

    func parar() async {
        await withCheckedContinuation { parada in
            aguardandoSoltar = parada
            aguardandoChegar?.resume()
            aguardandoChegar = nil
        }
    }

    func esperarChegar() async {
        if aguardandoSoltar != nil { return }
        await withCheckedContinuation { aguardandoChegar = $0 }
    }

    func soltar() {
        aguardandoSoltar?.resume()
        aguardandoSoltar = nil
    }
}

final class AcessoTests: XCTestCase {
    fileprivate var cofre = CofreNaMemoria()
    var navegador = Navegador()
    fileprivate var relogio = Relogio()

    override func setUp() {
        Emissor.zerar()
        (cofre, navegador, relogio) = (CofreNaMemoria(), Navegador(), Relogio())
    }

    func acesso(
        origem: String = "https://servico.exemplo.invalid", validade: Duration = .seconds(600),
        espera: Duration = .milliseconds(20), aoReceber: @escaping @Sendable () async -> Void = {},
        aoRetomarLeitura: @escaping @Sendable () async -> Void = {}
    ) -> Acesso {
        let rede = URLSessionConfiguration.ephemeral
        rede.protocolClasses = [Emissor.self]
        let (navegador, relogio) = (navegador, relogio)
        return Acesso(
            origem: URL(string: origem)!, aparelho: Aparelho(nome: "Mac de ensaio", versao: "0.1.0"),
            cofre: cofre, validade: validade, espera: espera, agora: { relogio.agora },
            rede: rede, abrir: { navegador.abrir($0) }, voltou: { navegador.voltou() },
            aoReceber: aoReceber, aoRetomarLeitura: aoRetomarLeitura)
    }

    /// A troca acontece depois da resposta ao navegador.
    private func esperar(_ acesso: Acesso, _ estado: EstadoDoAcesso) async throws -> SituacaoDoAcesso {
        for _ in 0..<200 {
            let situacao = await acesso.situacao()
            if situacao.estado == estado { return situacao }
            try await Task.sleep(for: .milliseconds(10))
        }
        let ultima = await acesso.situacao()
        XCTFail("esperava \(estado), ficou \(ultima)")
        return ultima
    }

    @discardableResult
    private func entrar(_ acesso: Acesso, conta: String = "conta-a", codigo: String = "codigo-1")
        async throws -> SituacaoDoAcesso
    {
        _ = await acesso.entrar()
        try Emissor.autorizar(navegador, conta: conta, codigo: codigo)
        _ = try await navegador.voltar(["code": codigo, "state": try navegador.campo("state")])
        return try await esperar(acesso, .conectado)
    }

    func testSemTentativaNemSessaoMostraAEntrada() async {
        let situacao = await acesso().situacao()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
    }

    func testEntrarAbreONavegadorEORetornoCertoConecta() async throws {
        let acesso = acesso()

        let entrando = await acesso.entrar()

        XCTAssertEqual(entrando, SituacaoDoAcesso(.entrando))
        XCTAssertEqual(navegador.pedidos.count, 1)
        try Emissor.autorizar(navegador, conta: "conta-a", codigo: "codigo-1")
        let status = try await navegador.voltar(["code": "codigo-1", "state": try navegador.campo("state")])
        XCTAssertEqual(status, 200)
        _ = try await esperar(acesso, .conectado)
        let credencial = try await acesso.credencial()
        XCTAssertEqual(credencial.token, "acesso-1")
        XCTAssertEqual(credencial.conta, "conta-a")
        XCTAssertEqual(navegador.vezesQueVoltou, 1, "o app vem para a frente")
    }

    func testAInstalacaoENomeDoMacVaoNoCorpoENuncaNoEndereco() async throws {
        let acesso = acesso()

        try await entrar(acesso)

        let troca = try XCTUnwrap(Emissor.pedidos.first)
        let instalacao = try XCTUnwrap(troca["installation_id"])
        XCTAssertEqual(instalacao.count, 43)
        XCTAssertEqual(troca["device_name"], "Mac de ensaio")
        XCTAssertEqual(troca["app_version"], "0.1.0")
        let endereco = navegador.pedidos[0].absoluteString
        for proibido in [instalacao, "ensaio", "0.1.0", "conta-a", "device", "installation"] {
            XCTAssertFalse(endereco.contains(proibido), proibido)
        }
    }

    func testAMesmaInstalacaoValeAoEntrarDeNovoEAoTrocarDeConta() async throws {
        try await entrar(acesso())
        let outroProcesso = acesso()
        try await entrar(outroProcesso, conta: "conta-b", codigo: "codigo-2")

        let instalacoes = Emissor.pedidos.compactMap { $0["installation_id"] }
        XCTAssertEqual(instalacoes.count, 2)
        XCTAssertEqual(Set(instalacoes).count, 1)
        let conta = try await outroProcesso.credencial().conta
        XCTAssertEqual(conta, "conta-b")
    }

    func testSairApagaOAcessoGuardadoEContinuaOMesmoAparelho() async throws {
        let acesso = acesso()
        try await entrar(acesso)
        let guardada = await acesso.contaGuardada()
        XCTAssertEqual(guardada, "conta-a")

        try await acesso.sair()

        let reaberto = self.acesso()
        let situacao = await reaberto.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
        let sobrou = await reaberto.contaGuardada()
        XCTAssertNil(sobrou)
        XCTAssertFalse(cofre.texto.contains("acesso-1"))
        try await entrar(reaberto, conta: "conta-b", codigo: "codigo-2")
        XCTAssertEqual(Set(Emissor.pedidos.compactMap { $0["installation_id"] }).count, 1)
    }

    func testEncerrarOAparelhoUsaOAcessoDeleEDizQuandoOServicoNaoConfirmou() async throws {
        let acesso = acesso()
        let semNada = await acesso.encerrarNoServico()
        XCTAssertTrue(semNada)
        try await entrar(acesso)

        let feito = await acesso.encerrarNoServico()

        XCTAssertTrue(feito)
        XCTAssertEqual(Emissor.mudar { $0.encerramentos }, ["Bearer acesso-1"])
        Emissor.mudar { $0.semRede = true }
        let semRede = await acesso.encerrarNoServico()
        XCTAssertFalse(semRede)
    }

    func testReabrirOAppContinuaConectadoSemIrAoNavegador() async throws {
        try await entrar(acesso())

        let reaberto = acesso()
        let situacao = await reaberto.situacao()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.conectado))
        let token = try await reaberto.credencial().token
        XCTAssertEqual(token, "acesso-1")
        XCTAssertEqual(navegador.pedidos.count, 1)
        XCTAssertEqual(Emissor.pedidos.count, 1, "o acesso guardado ainda vale")
    }

    func testOQueFoiGuardadoNaoValeParaOutroServico() async throws {
        try await entrar(acesso())

        let outro = acesso(origem: "https://outro.exemplo.invalid")
        let situacao = await outro.situacao()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
    }

    // MARK: - O retorno

    func testRetornoQueNaoEDestaTentativaEIgnoradoEOCertoAindaVale() async throws {
        let acesso = acesso()
        _ = await acesso.entrar()
        try Emissor.autorizar(navegador, conta: "conta-a", codigo: "codigo-1")
        let estado = try navegador.campo("state")

        let trocado = try await navegador.voltar(["code": "codigo-1", "state": "estado-de-outra-tentativa"])
        let outroNome = try await navegador.voltar(
            ["code": "codigo-1", "state": estado], host: "exemplo.invalid")

        XCTAssertEqual([trocado, outroNome], [404, 404])
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrando))
        XCTAssertTrue(Emissor.pedidos.isEmpty)
        _ = try await navegador.voltar(["code": "codigo-1", "state": estado])
        _ = try await esperar(acesso, .conectado)
    }

    func testDepoisDoRetornoNinguemMaisOuve() async throws {
        let acesso = acesso()
        try await entrar(acesso)

        let repetido = try await navegador.voltar(
            ["code": "codigo-1", "state": try navegador.campo("state")])

        XCTAssertNil(repetido)
        XCTAssertEqual(Emissor.pedidos.count, 1)
    }

    func testRecusarNoNavegadorVoltaParaAEntrada() async throws {
        let acesso = acesso()
        _ = await acesso.entrar()

        _ = try await navegador.voltar(["error": "access_denied", "state": try navegador.campo("state")])

        let situacao = try await esperar(acesso, .entrada)
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada, aviso: .recusada))
        XCTAssertTrue(Emissor.pedidos.isEmpty)
    }

    func testCancelarFechaAPortaEDeixaOAppComoEstava() async throws {
        let acesso = acesso()
        _ = await acesso.entrar()
        let estado = try navegador.campo("state")

        let situacao = await acesso.cancelar()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
        let tarde = try await navegador.voltar(["code": "codigo-1", "state": estado])
        XCTAssertNil(tarde)
    }

    func testTentarDeNovoEncerraATentativaAnterior() async throws {
        let acesso = acesso()
        _ = await acesso.entrar()
        let primeira = try navegador.campo("redirect_uri")
        let estadoAntigo = try navegador.campo("state")

        _ = await acesso.entrar()

        XCTAssertNotEqual(try navegador.campo("state"), estadoAntigo)
        let retornoAntigo = ["code": "codigo-1", "state": estadoAntigo]
        // A porta antiga fecha; e o estado antigo na porta nova não serve.
        if try navegador.campo("redirect_uri") != primeira {
            let fechada = try await navegador.voltar(retornoAntigo, para: primeira)
            XCTAssertNil(fechada)
        }
        let naNova = try await navegador.voltar(retornoAntigo)
        XCTAssertEqual(naNova, 404)
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrando))
        XCTAssertTrue(Emissor.pedidos.isEmpty)
    }

    func testATentativaVenceEFechaAPorta() async throws {
        let acesso = acesso(validade: .milliseconds(100))
        _ = await acesso.entrar()
        let estado = try navegador.campo("state")

        let situacao = try await esperar(acesso, .entrada)

        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada, aviso: .vencida))
        let tarde = try await navegador.voltar(["code": "codigo-1", "state": estado])
        XCTAssertNil(tarde)
    }

    func testCancelarDuranteATrocaDescartaOQueVoltar() async throws {
        let acesso = acesso()
        _ = await acesso.entrar()
        try Emissor.autorizar(navegador, conta: "conta-a", codigo: "codigo-1")
        Emissor.mudar { $0.atraso = 0.3 }
        _ = try await navegador.voltar(["code": "codigo-1", "state": try navegador.campo("state")])

        _ = await acesso.cancelar()
        try await Task.sleep(for: .milliseconds(500))

        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada))
        XCTAssertFalse(cofre.texto.contains("acesso-1"))
    }

    func testCodigoRecusadoNaTrocaVoltaParaAEntrada() async throws {
        let acesso = acesso()
        _ = await acesso.entrar()

        _ = try await navegador.voltar(["code": "de-outro-lugar", "state": try navegador.campo("state")])

        let situacao = try await esperar(acesso, .entrada)
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada, aviso: .falhou))
    }

    // MARK: - Renovação

    fileprivate func conectadoComAcessoVencido() async throws -> Acesso {
        let acesso = acesso()
        try await entrar(acesso)
        relogio.avancar(3600)
        return acesso
    }

    func testLeiturasSemRedeRecebemAPrimeiraFalhaECompartilhamARetomada() async throws {
        let aviso = Anotado()
        let acesso = acesso(espera: .milliseconds(400), aoRetomarLeitura: { aviso.anotar("retomou") })
        try await entrar(acesso)
        relogio.avancar(3600)
        Emissor.mudar { $0.semRede = true }

        let relogio = ContinuousClock()
        let inicio = relogio.now
        await withTaskGroup(of: FalhaDeAcesso?.self) { grupo in
            for _ in 0..<8 {
                grupo.addTask {
                    do {
                        _ = try await acesso.credencialParaLeitura()
                        return nil
                    } catch { return error as? FalhaDeAcesso }
                }
            }
            for await resultado in grupo { XCTAssertEqual(resultado, .semInternet) }
        }
        XCTAssertEqual(Emissor.renovacoesPedidas, 1, "a cópia aparece antes da espera do segundo pedido")
        XCTAssertLessThan(inicio.duration(to: relogio.now), .milliseconds(400))

        Emissor.mudar { $0.semRede = false }
        try await esperarAviso(aviso)
        let credencial = try await acesso.credencialParaLeitura()
        XCTAssertEqual(credencial.token, "acesso-2")
        XCTAssertEqual(Emissor.renovacoesPedidas, 2)
        let renovacoes = Emissor.pedidos.filter { $0["grant_type"] == "refresh_token" }
        XCTAssertEqual(renovacoes.first, renovacoes.last)
    }

    private func esperarAviso(_ aviso: Anotado) async throws {
        for _ in 0..<180 {
            if aviso.texto == "retomou" { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("a leitura aberta não foi avisada")
    }

    func testRetomadaRecusadaAvisaALeituraEAProximaRecebeSemSessao() async throws {
        let aviso = Anotado()
        let acesso = acesso(espera: .milliseconds(300), aoRetomarLeitura: { aviso.anotar("retomou") })
        try await entrar(acesso)
        relogio.avancar(3600)
        Emissor.mudar { $0.semRede = true }
        do {
            _ = try await acesso.credencialParaLeitura()
            XCTFail("esperava falta de conexão")
        } catch let erro as FalhaDeAcesso {
            XCTAssertEqual(erro, .semInternet)
        }

        Emissor.mudar { estado in
            estado.semRede = false
            estado.renovacoes.removeAll()
        }
        try await esperarAviso(aviso)
        do {
            _ = try await acesso.credencialParaLeitura()
            XCTFail("esperava sessão recusada")
        } catch let erro as FalhaDeAcesso {
            XCTAssertEqual(erro, .semSessao)
        }
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao.estado, .pausado)
        let pedidos = Emissor.pedidos.filter { $0["grant_type"] == "refresh_token" }
        XCTAssertEqual(pedidos.count, 3)
        XCTAssertTrue(pedidos.allSatisfy { $0 == pedidos.first })
    }

    func testLeituraEsperaUmaRenovacaoLentaQueContinuaConectada() async throws {
        let aviso = Anotado()
        let acesso = acesso(espera: .milliseconds(40), aoRetomarLeitura: { aviso.anotar("retomou") })
        try await entrar(acesso)
        relogio.avancar(3600)
        Emissor.mudar { $0.atraso = 0.3 }

        let credencial = try await acesso.credencialParaLeitura()

        XCTAssertEqual(credencial.token, "acesso-2")
        XCTAssertEqual(Emissor.renovacoesPedidas, 1)
        XCTAssertEqual(aviso.texto, "", "a leitura aguardou a resposta")
    }

    func testRespostaDeRenovacaoDeANaoSobrepoeAEntradaDaContaB() async throws {
        let resposta = RespostaEmEspera()
        let acesso = acesso(aoReceber: { await resposta.parar() })
        try await entrar(acesso)
        relogio.avancar(3600)

        let pedidoA = Task { try await acesso.credencial() }
        await resposta.esperarChegar()
        do {
            try await entrar(acesso, conta: "conta-b", codigo: "codigo-2")
        } catch {
            await resposta.soltar()
            throw error
        }
        await resposta.soltar()

        switch await pedidoA.result {
        case .success: XCTFail("o pedido antigo recebeu a credencial depois da troca")
        case .failure(let erro): XCTAssertEqual(erro as? FalhaDeAcesso, .semSessao)
        }
        let naMemoria = try await acesso.credencial()
        let noCofre = try await self.acesso().credencial()
        XCTAssertEqual(naMemoria.conta, "conta-b")
        XCTAssertEqual(noCofre.conta, "conta-b")
        XCTAssertEqual(noCofre.token, "acesso-3")
        XCTAssertEqual(Emissor.renovacoesPedidas, 1)
    }

    func testOitoHorasParadoSemRedePreservaAcessoERenovaNoPrimeiroUsoComRede() async throws {
        let aviso = Anotado()
        let acesso = acesso(espera: .milliseconds(40), aoRetomarLeitura: { aviso.anotar("retomou") })
        try await entrar(acesso)
        relogio.avancar(8 * 60 * 60)
        XCTAssertEqual(Emissor.renovacoesPedidas, 0, "não renova só porque o tempo passou")
        let contaAntes = await acesso.conta()
        XCTAssertEqual(contaAntes, "conta-a")

        Emissor.mudar { $0.semRede = true }
        do {
            _ = try await acesso.credencialParaLeitura()
            XCTFail("sem rede não há credencial renovada")
        } catch {
            XCTAssertEqual(error as? FalhaDeAcesso, .semInternet)
        }
        let contaSemRede = await acesso.conta()
        XCTAssertEqual(contaSemRede, "conta-a")
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.conectado))

        Emissor.mudar { $0.semRede = false }
        try await esperarAviso(aviso)
        let credencial = try await acesso.credencialParaLeitura()
        XCTAssertEqual(credencial.token, "acesso-2")
        XCTAssertEqual(credencial.conta, "conta-a")
        XCTAssertGreaterThanOrEqual(Emissor.renovacoesPedidas, 2)
    }

    func testLeiturasHorariasEmOitoHorasContamAsRenovacoesNativas() async throws {
        let acesso = acesso()
        try await entrar(acesso)
        for _ in 0..<8 {
            relogio.avancar(60 * 60)
            _ = try await acesso.credencialParaLeitura()
        }
        XCTAssertEqual(Emissor.renovacoesPedidas, 8)
    }

    func testVariosPedidosJuntosRenovamUmaVezSo() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.atraso = 0.1 }

        let tokens = try await withThrowingTaskGroup(of: String.self) { grupo in
            for _ in 0..<12 { grupo.addTask { try await acesso.credencial().token } }
            return try await grupo.reduce(into: Set<String>()) { $0.insert($1) }
        }

        XCTAssertEqual(tokens, ["acesso-2"])
        XCTAssertEqual(Emissor.renovacoesPedidas, 1)
        XCTAssertNil(Emissor.pedidos.last?["installation_id"], "a instalação não vai na renovação")
    }

    func testRespostaPerdidaNaoDerrubaAPessoa() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.perderRespostas = 1 }

        let token = try await acesso.credencial().token

        XCTAssertEqual(token, "acesso-2", "o serviço repete o mesmo par dentro da folga")
        XCTAssertEqual(Emissor.renovacoesPedidas, 2)
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.conectado))
    }

    func testRecusaQuandoAPrimeiraAindaEstaEmCursoEsperaETentaMaisUmaVez() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar {
            $0.perderRespostas = 1
            $0.emAndamento = 1
        }
        // A primeira se perde sem ser processada como recusa; a segunda chega com ela em curso.
        Emissor.mudar { $0.perderRespostas = 0; $0.emAndamento = 0; $0.semRede = true }
        do {
            _ = try await acesso.credencial()
            XCTFail("sem rede não há token")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semInternet) }
        Emissor.mudar { $0.semRede = false; $0.emAndamento = 1 }

        let token = try await acesso.credencial().token

        XCTAssertEqual(token, "acesso-2")
    }

    func testConcessaoRecusadaPausaSemApagarAContaNemAInstalacao() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.renovacoes = [:] }

        do {
            _ = try await acesso.credencial()
            XCTFail("não há token")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semSessao) }

        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.pausado))
        // Pausar não apaga o par: quem o substitui é a entrada nova.
        XCTAssertTrue(cofre.texto.contains("acesso-1"))
        XCTAssertTrue(cofre.texto.contains("renovacao-1"))
        XCTAssertTrue(cofre.texto.contains("conta-a"))
        XCTAssertEqual(Emissor.renovacoesPedidas, 2, "só pausa na segunda recusa")
        let reaberto = self.acesso()
        let depois = await reaberto.situacao()
        XCTAssertEqual(depois, SituacaoDoAcesso(.pausado))
        let conta = await reaberto.conta()
        XCTAssertNil(conta)
        do {
            _ = try await reaberto.credencial()
            XCTFail("pausado não pede")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semSessao) }
        XCTAssertEqual(Emissor.renovacoesPedidas, 2)
        try await entrar(reaberto, codigo: "codigo-2")
        XCTAssertEqual(Set(Emissor.pedidos.compactMap { $0["installation_id"] }).count, 1)
    }

    /// A cópia só sai do Mac se a conta guardada ainda disser qual é a dela.
    func testContaExcluidaNaoInsisteEContinuaDizendoQualEraAConta() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.contaExcluida = true }

        do {
            _ = try await acesso.credencial()
            XCTFail("não há conta")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .contaExcluida) }

        XCTAssertEqual(Emissor.renovacoesPedidas, 1, "a resposta é definitiva")
        let conta = await acesso.conta()
        XCTAssertEqual(conta, "conta-a")
        let encerrado = await acesso.encerrarNoServico()
        XCTAssertTrue(encerrado, "não há o que encerrar no serviço")
    }

    func testContaSuspensaEhDitaENaoPausa() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.contaSuspensa = true }

        do {
            _ = try await acesso.credencial()
            XCTFail("a conta está suspensa")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .contaSuspensa) }

        XCTAssertEqual(Emissor.renovacoesPedidas, 1, "a resposta não muda repetindo")
        // Desistindo pela web, o mesmo acesso volta a servir.
        Emissor.mudar { $0.contaSuspensa = false }
        _ = try await acesso.credencial()
    }

    func testSemRedeNaoPausaNemApaga() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.semRede = true }

        do {
            _ = try await acesso.credencial()
            XCTFail("sem rede não há token")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semInternet) }

        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.conectado))
        Emissor.mudar { $0.semRede = false }
        let token = try await acesso.credencial().token
        XCTAssertEqual(token, "acesso-2")
    }

    func testFalhaDoServicoNaoPausa() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.falhaDoServico = true }

        do {
            _ = try await acesso.credencial()
            XCTFail("não há token")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semResposta) }

        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.conectado))
    }

    func testAcessoRecusadoRenovaUmaVezEDepoisPausa() async throws {
        let acesso = acesso()
        try await entrar(acesso)

        let segunda = try await acesso.recusada("acesso-1")
        XCTAssertEqual(segunda.token, "acesso-2")
        // Um pedido atrasado com o token antigo não renova de novo.
        let atrasada = try await acesso.recusada("acesso-1")
        XCTAssertEqual(atrasada.token, "acesso-2")
        XCTAssertEqual(Emissor.renovacoesPedidas, 1)

        await acesso.encerrado("acesso-2")

        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao, SituacaoDoAcesso(.pausado))
        XCTAssertTrue(cofre.texto.contains("renovacao-2"))
    }

    func testAContaDaTelaSaiSemRede() async throws {
        let acesso = acesso()
        var conta = await acesso.conta()
        XCTAssertNil(conta)
        try await entrar(acesso)
        relogio.avancar(3600)
        Emissor.mudar { $0.semRede = true }

        conta = await acesso.conta()

        XCTAssertEqual(conta, "conta-a")
    }

    func testACredencialLevaTudoOQueNaoPodeVoltarNaResposta() async throws {
        let acesso = acesso()
        try await entrar(acesso)
        let instalacao = try XCTUnwrap(Emissor.pedidos.first?["installation_id"])

        let credencial = try await acesso.credencial()

        XCTAssertEqual(Set(credencial.segredos), ["acesso-1", "renovacao-1", instalacao])
    }

    func testItemQueNaoAbreViraUmEstadoSemPerguntarNada() async throws {
        try await entrar(acesso())
        cofre.negarLeitura()
        let antes = cofre.leituras(de: "sessao")

        let reaberto = acesso()
        var situacoes: [SituacaoDoAcesso] = []
        for _ in 0..<3 {
            situacoes.append(await reaberto.situacao())
            _ = await reaberto.conta()
            _ = try? await reaberto.credencial()
        }

        XCTAssertEqual(situacoes, Array(repeating: SituacaoDoAcesso(.trancado), count: 3))
        XCTAssertEqual(cofre.leituras(de: "sessao") - antes, 1)
        XCTAssertEqual(cofre.vezesQuePerguntou, 0, "abrir o app nunca pergunta")
    }

    func testDepoisDeAPessoaAgirOItemAbreSemNavegador() async throws {
        try await entrar(acesso())
        cofre.negarLeitura()
        let reaberto = acesso()
        _ = await reaberto.situacao()
        let abertosAntes = navegador.pedidos.count

        let situacao = await reaberto.entrar()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.conectado))
        XCTAssertEqual(cofre.vezesQuePerguntou, 1)
        XCTAssertEqual(navegador.pedidos.count, abertosAntes, "o que abriu não pede entrada nova")
        let token = try await reaberto.credencial().token
        XCTAssertEqual(token, "acesso-1")
        // Regravado por quem abriu, a próxima execução lê sem perguntar.
        let depois = await self.acesso().situacao()
        XCTAssertEqual(depois, SituacaoDoAcesso(.conectado))
    }

    func testNegadoODialogoSegueParaONavegadorEEntraDeNovo() async throws {
        try await entrar(acesso())
        let instalacaoAntiga = try cofre.ler("instalacao")
        cofre.negarLeitura()
        cofre.negarAoPerguntar()
        let reaberto = acesso()
        _ = await reaberto.situacao()

        try await entrar(reaberto, codigo: "codigo-2")

        XCTAssertEqual(cofre.vezesQuePerguntou, 1)
        let token = try await reaberto.credencial().token
        XCTAssertEqual(token, "acesso-2")
        XCTAssertNotEqual(try cofre.ler("instalacao"), instalacaoAntiga, "o que não abre dá lugar a outro")
        let depois = await self.acesso().situacao()
        XCTAssertEqual(depois, SituacaoDoAcesso(.conectado))
    }

    func testCancelarAEntradaDeQuemEstavaTrancadoVoltaAoEstadoTrancado() async throws {
        try await entrar(acesso())
        cofre.negarLeitura()
        cofre.negarAoPerguntar()
        let reaberto = acesso()
        _ = await reaberto.entrar()
        XCTAssertEqual(cofre.vezesQuePerguntou, 1, "a entrada direta deve tentar abrir o item trancado")

        let situacao = await reaberto.cancelar()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.trancado))
    }

    func testCancelarPausadoContinuaPausado() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.renovacoes = [:] }
        _ = try? await acesso.credencial()

        _ = await acesso.entrar()
        let situacao = await acesso.cancelar()

        XCTAssertEqual(situacao, SituacaoDoAcesso(.pausado))
    }
}

// MARK: - Resposta de renovação fora do contrato

extension AcessoTests {
    private static var boa: [String: Any] {
        [
            "access_token": "acesso-sintetico", "token_type": "Bearer", "expires_in": 3600,
            "refresh_token": "renovacao-sintetica",
        ]
    }

    func testRespostaForaDoContratoNaoTocaNoParGuardado() async throws {
        let casos: [(String, String, Any?)] = [
            ("expires_in booleano", "expires_in", true), ("expires_in em texto", "expires_in", "3600"),
            ("expires_in zero", "expires_in", 0), ("expires_in negativo", "expires_in", -1),
            ("expires_in fração", "expires_in", 3600.5), ("expires_in enorme", "expires_in", 1e12),
            ("expires_in acima de um dia", "expires_in", 86_401), ("expires_in ausente", "expires_in", nil),
            ("expires_in nulo", "expires_in", NSNull()),
            ("token de acesso vazio", "access_token", ""), ("token de acesso com espaço", "access_token", "a b"),
            ("token de acesso enorme", "access_token", String(repeating: "a", count: 4097)),
            ("token de renovação vazio", "refresh_token", ""), ("sem token de renovação", "refresh_token", nil),
            ("tipo de token errado", "token_type", "mac"), ("tipo de token ausente", "token_type", nil),
            ("conta diferente da aberta", "account", "conta-b"), ("conta que não é texto", "account", 7),
            ("aparelho diferente", "device_id", String(repeating: "x", count: 43)),
            ("scope que não é texto", "scope", false), ("scope nulo", "scope", NSNull()),
        ]
        for (nome, campo, valor) in casos {
            Emissor.zerar()
            (cofre, navegador, relogio) = (CofreNaMemoria(), Navegador(), Relogio())
            let acesso = try await conectadoComAcessoVencido()
            var resposta = Self.boa
            resposta[campo] = valor
            let corpo = try JSONSerialization.data(withJSONObject: resposta)
            Emissor.mudar { $0.respostaDeRenovacao = corpo }

            do {
                _ = try await acesso.credencial()
                XCTFail("\(nome): foi aceita")
            } catch {
                XCTAssertEqual(error as? FalhaDeAcesso, .semResposta, nome)
            }

            XCTAssertTrue(cofre.texto.contains("renovacao-1"), nome)
            XCTAssertTrue(cofre.texto.contains("acesso-1"), nome)
            XCTAssertFalse(cofre.texto.contains("sintetic"), nome)
            // O par continua valendo: quando o serviço responde direito, renova com ele.
            Emissor.mudar { $0.respostaDeRenovacao = nil }
            let token = try await acesso.credencial().token
            XCTAssertEqual(token, "acesso-2", nome)
        }
    }

    func testRespostaNoFormatoDoContratoRenova() async throws {
        let acesso = try await conectadoComAcessoVencido()
        let corpo = try JSONSerialization.data(withJSONObject: Self.boa)
        Emissor.mudar { $0.respostaDeRenovacao = corpo }

        let token = try await acesso.credencial().token

        XCTAssertEqual(token, "acesso-sintetico")
    }
}

// MARK: - Retomada da renovação

extension AcessoTests {
    func testATentativaFicaNoChaveiroAntesDoPedido() async throws {
        let acesso = try await conectadoComAcessoVencido()
        let (visto, cofre) = (Anotado(), cofre)
        Emissor.mudar { $0.aoRenovar = { visto.anotar(cofre.texto) } }

        _ = try await acesso.credencial()

        XCTAssertTrue(visto.texto.contains(#""renovando":true"#), visto.texto)
        XCTAssertTrue(visto.texto.contains("renovacao-1"))
        XCTAssertFalse(cofre.texto.contains("renovando"), "resposta gravada, tentativa encerrada")
    }

    func testReabertoDuranteARenovacaoUmaRecusaPassageiraNaoPausa() async throws {
        let acesso = try await conectadoComAcessoVencido()
        Emissor.mudar { $0.perderRespostas = 2 }
        let primeira = try? await acesso.credencial()
        XCTAssertNil(primeira)

        let reaberto = self.acesso()
        Emissor.mudar { $0.emAndamento = 1 }
        let credencial = try await reaberto.credencial()

        XCTAssertEqual(credencial.token, "acesso-2")
    }

    func testReabertoContinuaATentativaMesmoComOAcessoNoPrazo() async throws {
        let acesso = acesso()
        try await entrar(acesso)
        // Este caso já caiu uma vez na máquina de prova: a linha diz o que veio e o que foi pedido.
        var (veioNaPrimeira, veioNaSegunda) = ("não chegou", "não chegou")
        defer {
            let (pedidos, aPerder) = Emissor.mudar { ($0.pedidos, $0.perderRespostas) }
            let enviados = pedidos.map { $0["refresh_token"] ?? $0["grant_type"] ?? "?" }.joined(separator: ",")
            let linha = "reaberto: primeira=\(veioNaPrimeira) segunda=\(veioNaSegunda) pedidos=\(enviados) a-perder=\(aPerder)\n"
            FileHandle.standardError.write(Data(linha.utf8))
        }
        Emissor.mudar { $0.perderRespostas = 2 }
        // O serviço recusou o acesso, e a renovação ficou sem resposta.
        let primeira = try? await acesso.recusada("acesso-1")
        veioNaPrimeira = primeira?.token ?? "nada"
        XCTAssertNil(primeira)

        let token: String
        do {
            token = try await self.acesso().credencial().token
        } catch {
            veioNaSegunda = "\(error)"
            throw error
        }
        veioNaSegunda = token

        XCTAssertEqual(token, "acesso-2")
        XCTAssertEqual(
            Set(Emissor.pedidos.compactMap { $0["refresh_token"] }), ["renovacao-1"], "o mesmo pedido")
    }

    func testSemPoderAnotarATentativaNaoPede() async throws {
        let acesso = try await conectadoComAcessoVencido()
        cofre.negarGravacao(true)

        do {
            _ = try await acesso.credencial()
            XCTFail("não há token")
        } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semResposta) }

        XCTAssertEqual(Emissor.renovacoesPedidas, 0)
        cofre.negarGravacao(false)
        let token = try await acesso.credencial().token
        XCTAssertEqual(token, "acesso-2")
    }

    func testInterrompidoEntreReceberEGravarRetomaAoReabrir() async throws {
        let acesso = try await conectadoComAcessoVencido()
        // Como um processo encerrado ali: a resposta chegou e nada dela foi gravado.
        let cofre = cofre
        Emissor.mudar { $0.aoRenovar = { cofre.negarGravacao(true) } }
        // Usar o acesso novo apagaria no serviço a resposta que ainda dá para pedir de novo.
        let entregue = try? await acesso.credencial()
        XCTAssertNil(entregue, "entregou um par que não está guardado")
        XCTAssertFalse(cofre.texto.contains("renovacao-2"))
        cofre.negarGravacao(false)
        Emissor.mudar { $0.aoRenovar = nil }

        let token = try await self.acesso().credencial().token

        XCTAssertEqual(token, "acesso-2", "o serviço repete o mesmo par dentro da folga")
    }

    func testParQueNaoFoiGravadoEsperaOChaveiroSemPedirDeNovo() async throws {
        let acesso = try await conectadoComAcessoVencido()
        let cofre = cofre
        Emissor.mudar { $0.aoRenovar = { cofre.negarGravacao(true) } }
        for _ in 0..<2 {
            do {
                _ = try await acesso.credencial()
                XCTFail("o par ainda não está guardado")
            } catch { XCTAssertEqual(error as? FalhaDeAcesso, .semResposta) }
        }
        cofre.negarGravacao(false)

        let token = try await acesso.credencial().token

        XCTAssertEqual(token, "acesso-2")
        XCTAssertTrue(cofre.texto.contains("renovacao-2"))
        // O Chaveiro pode demorar mais que a folga do serviço: o par recebido espera aqui.
        XCTAssertEqual(Emissor.renovacoesPedidas, 1)
    }
}


// MARK: - Valor de instalação

extension AcessoTests {
    func testInstalacaoInvalidaValeComoAusenteEAEntradaFunciona() async throws {
        let casos = [
            "corrompido", "", String(repeating: "a", count: 44), String(repeating: "a", count: 42) + "=",
        ]
        for caso in casos + [String(decoding: [0xFF, 0xFE], as: UTF8.self)] {
            Emissor.zerar()
            (cofre, navegador, relogio) = (CofreNaMemoria(), Navegador(), Relogio())
            try cofre.guardar(Data(caso.utf8), em: "instalacao")

            try await entrar(acesso())

            let nova = String(decoding: try XCTUnwrap(cofre.ler("instalacao")), as: UTF8.self)
            XCTAssertEqual(nova.count, 43, caso)
            XCTAssertNotEqual(nova, caso)
            XCTAssertEqual(Emissor.pedidos.first?["installation_id"], nova, caso)
        }
    }
}
