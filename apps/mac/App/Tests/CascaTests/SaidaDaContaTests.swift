import AppKit
import DadosLocais
import ShellKit
import XCTest

@testable import Casca

/// A cópia de uma conta, sem disco nem Chaveiro: o que interessa é o que a saída manda fazer.
@MainActor
private final class CopiaDeMentira: CopiaNaCasca {
    var pendentes: Int? = 2
    private(set) var apagadas: [String] = []

    func contaMudou(de anterior: String?, para nova: String?) {}
    func situacao(tela: Int) -> RespostaDoServico { RespostaDoServico(.dados(Data("{}".utf8))) }
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico {
        situacao(tela: tela)
    }
    func pendencias(de titular: String) -> Int? { pendentes }
    var falhas = 0
    func apagar(de titular: String) async throws {
        if falhas > 0 {
            falhas -= 1
            throw CocoaError(.fileWriteUnknown)
        }
        apagadas.append(titular)
    }
}

@MainActor
final class SaidaDaContaTests: XCTestCase {
    private func montar(conta: String? = "conta-a") async -> (Casca, CopiaDeMentira, EntradaFalsa) {
        let copia = CopiaDeMentira()
        let entrada = EntradaFalsa()
        if let conta { await entrada.conectar(conta) }
        let casca = Casca(
            pacote: Pacote(raiz: URL(fileURLWithPath: NSTemporaryDirectory())), servico: ServicoFalso(),
            entrada: entrada, dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
        return (casca, copia, entrada)
    }

    private func dados(_ resposta: RespostaDoServico) throws -> NSDictionary {
        guard case .dados(let dados) = resposta.resultado else {
            XCTFail("sem dados: \(resposta.resultado)")
            return [:]
        }
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: dados) as? NSDictionary)
    }

    func testDizQuantasMudancasFaltamEnviar() async throws {
        let (casca, _, _) = await montar()
        let situacao = try dados(await casca.atenderASaida(.situacao))
        XCTAssertEqual(situacao, ["pendencias": 2, "saiu": false])
    }

    func testOEnvioDoDriveEmAndamentoEntraNaContagem() async throws {
        let (casca, copia, _) = await montar()
        casca.enviosDoDrive = { 1 }

        let situacao = try dados(await casca.atenderASaida(.situacao))
        XCTAssertEqual(situacao, ["pendencias": 3, "saiu": false])
        // Quem viu só as mudanças da cópia não confirmou o arquivo.
        _ = await casca.atenderASaida(.sair(vistas: 2))
        XCTAssertEqual(copia.apagadas, [])
    }

    func testNaoDescartaOQueAPessoaNaoViu() async throws {
        let (casca, copia, entrada) = await montar()
        for vistas in [0, 1] {
            let resposta = try dados(await casca.atenderASaida(.sair(vistas: vistas)))
            XCTAssertEqual(resposta, ["pendencias": 2, "saiu": false])
        }
        // Visto um número, a contagem que some também não autoriza.
        copia.pendentes = nil
        _ = await casca.atenderASaida(.sair(vistas: 2))
        XCTAssertEqual(copia.apagadas, [])
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, [])
    }

    func testSairApagaOAcessoEACopiaDaConta() async throws {
        let (casca, copia, entrada) = await montar()
        let resposta = try dados(await casca.atenderASaida(.sair(vistas: 2)))
        XCTAssertEqual(resposta, ["pendencias": 0, "saiu": true])
        XCTAssertEqual(copia.apagadas, ["conta-a"])
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, ["encerrar", "sair"])
    }

    func testMudarDeContaESairEsquecemAsImagensVistas() async throws {
        let (casca, _, _) = await montar()
        let pedido = PedidoDoDrive.lerImagem(UUID())
        let imagem = RespostaDoServico(.dados(Data(#""data:image/jpeg;base64,AAAA""#.utf8)))
        let semInternet = RespostaDoServico(.falha(codigo: "sem_internet", mensagem: "x"))
        func ver(_ resposta: RespostaDoServico) -> RespostaDoServico {
            casca.imagensVistas.conferir(pedido, resposta, antes: "conta-a", agora: "conta-a")
        }
        casca.conta = "conta-a"
        _ = ver(imagem)
        XCTAssertEqual(ver(semInternet), imagem)
        casca.conta = "conta-b"
        XCTAssertEqual(ver(semInternet), semInternet)

        casca.conta = "conta-a"
        _ = ver(imagem)
        _ = await casca.atenderASaida(.sair(vistas: 2))
        XCTAssertEqual(ver(semInternet), semInternet)
    }

    func testSemAPaginaQuemConfirmaEOMacEContinuarNaoApaga() async throws {
        let (casca, copia, _) = await montar()
        var perguntadas: [Int?] = []
        casca.confirmarSaida = { pendencias, _ in
            perguntadas.append(pendencias)
            return false
        }
        await casca.confirmarSaidaNoMac()
        XCTAssertEqual(perguntadas, [2])
        XCTAssertEqual(copia.apagadas, [])
    }
    private func marca(confirmadas: Int? = 2, apagando: Bool = false) throws -> SaidaEmAndamento {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: pasta) }
        let marca = SaidaEmAndamento(pasta: pasta)
        try marca.anotar("conta-a", confirmadas: confirmadas, apagando: apagando)
        return marca
    }

    func testASaidaInterrompidaTerminaAntesDeQualquerTela() async throws {
        let (casca, copia, entrada) = await montar()
        casca.marcaDaSaida = try marca()

        XCTAssertTrue(casca.temSaidaPorTerminar)
        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(copia.apagadas, ["conta-a"])
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, ["encerrar", "sair"])
        XCTAssertFalse(casca.temSaidaPorTerminar)
        XCTAssertNil(casca.webView.url)
    }

    func testALimpezaQueFalhaERepetidaENaoAbreNada() async throws {
        let (casca, copia, _) = await montar()
        casca.marcaDaSaida = try marca()
        copia.falhas = 1
        var avisos = 0
        casca.avisarSaidaIncompleta = { [weak casca] _ in
            avisos += 1
            casca?.abrir()
            XCTAssertNil(casca?.webView.url)
            return true
        }

        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(avisos, 1)
        XCTAssertEqual(copia.apagadas, ["conta-a"])
    }

    func testDesistirDaLimpezaEncerraEDeixaAMarca() async throws {
        let (casca, copia, _) = await montar()
        casca.marcaDaSaida = try marca()
        copia.falhas = 1
        casca.avisarSaidaIncompleta = { _ in false }
        var encerrou = false
        casca.encerrarOApp = { encerrou = true }

        let segue = await casca.retomarSaida()

        XCTAssertFalse(segue)
        XCTAssertTrue(encerrou)
        XCTAssertEqual(casca.marcaDaSaida?.pendente()?.apagando, true, "o acesso já tinha saído")
    }

    func testNaRetomadaONumeroQueMudouVoltaASerPerguntadoENadaSaiSemOSim() async throws {
        let (casca, copia, entrada) = await montar()
        casca.marcaDaSaida = try marca()
        copia.pendentes = 3
        var perguntadas: [Int?] = []
        casca.confirmarSaida = { quantas, _ in
            perguntadas.append(quantas)
            return false
        }

        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(perguntadas, [3])
        XCTAssertEqual(copia.apagadas, [])
        XCTAssertFalse(casca.temSaidaPorTerminar)
        XCTAssertFalse(casca.terminandoSaida)
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, [])
    }

    func testNaRetomadaOSimAoNumeroNovoTerminaASaida() async throws {
        let (casca, copia, _) = await montar()
        casca.marcaDaSaida = try marca()
        copia.pendentes = 3
        var perguntadas: [Int?] = []
        casca.confirmarSaida = { quantas, _ in
            perguntadas.append(quantas)
            return true
        }

        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(perguntadas, [3])
        XCTAssertEqual(copia.apagadas, ["conta-a"])
        XCTAssertFalse(casca.temSaidaPorTerminar)
    }

    func testALimpezaQueJaTirouOAcessoTerminaSemPerguntar() async throws {
        let (casca, copia, _) = await montar()
        casca.marcaDaSaida = try marca(apagando: true)
        // Pela metade, a cópia já não conta o mesmo.
        copia.pendentes = 0
        casca.confirmarSaida = { _, _ in
            XCTFail("perguntou de novo sem haver o que confirmar")
            return false
        }

        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(copia.apagadas, ["conta-a"])
    }

    func testNaRetomadaOAcessoDeOutraContaNaoEApagado() async throws {
        let (casca, copia, entrada) = await montar(conta: "conta-b")
        casca.marcaDaSaida = try marca()
        var motivos: [SemSaida] = []
        casca.avisarSemSaida = { motivo, _ in motivos.append(motivo) }

        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(motivos, [.contaMudou])
        XCTAssertEqual(copia.apagadas, [])
        XCTAssertFalse(casca.temSaidaPorTerminar)
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, [])
    }

    func testSeNadaSaiuAEscolhaNaoFicaParaDepois() async throws {
        let (casca, copia, entrada) = await montar()
        casca.marcaDaSaida = try marca()
        try casca.marcaDaSaida?.concluir()
        await entrada.negarSaida()

        let resposta = await casca.atenderASaida(.sair(vistas: 2))

        guard case .falha("falha_local", _) = resposta.resultado else {
            return XCTFail("\(resposta.resultado)")
        }
        XCTAssertEqual(copia.apagadas, [])
        XCTAssertFalse(casca.temSaidaPorTerminar)
    }
    func testSemOServicoASaidaAconteceEAvisaQueOAparelhoContinuaNaLista() async throws {
        let (casca, copia, entrada) = await montar()
        casca.marcaDaSaida = try marca()
        await entrada.perderOServico()
        var avisos = 0
        casca.avisarAparelhoNaLista = { _ in avisos += 1 }

        let segue = await casca.retomarSaida()

        XCTAssertTrue(segue)
        XCTAssertEqual(copia.apagadas, ["conta-a"])
        XCTAssertEqual(avisos, 1)
    }

    func testOQueNasceDuranteAEsperaNaoSaiSemNovaConfirmacao() async throws {
        let (casca, copia, entrada) = await montar()
        casca.marcaDaSaida = try marca()
        try casca.marcaDaSaida?.concluir()
        await entrada.enquantoEncerra { copia.pendentes = 3 }

        let resposta = try dados(await casca.atenderASaida(.sair(vistas: 2)))

        XCTAssertEqual(resposta, ["pendencias": 3, "saiu": false])
        XCTAssertEqual(copia.apagadas, [])
        XCTAssertFalse(casca.temSaidaPorTerminar)
        XCTAssertFalse(casca.terminandoSaida)
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, ["encerrar"])
    }

    func testAPerguntaDoMacVoltaComONumeroNovo() async throws {
        let (casca, copia, entrada) = await montar()
        var perguntadas: [Int?] = []
        casca.confirmarSaida = { quantas, _ in
            perguntadas.append(quantas)
            return perguntadas.count == 1
        }
        await entrada.enquantoEncerra { copia.pendentes = 3 }

        await casca.confirmarSaidaNoMac()

        XCTAssertEqual(perguntadas, [2, 3])
        XCTAssertEqual(copia.apagadas, [])
    }

    func testDuranteASaidaNadaAbreNemMudaEFechadoOAppNadaEstaAnotado() async throws {
        let (casca, _, entrada) = await montar()
        let marca = try marca()
        try marca.concluir()
        casca.marcaDaSaida = marca
        await entrada.enquantoEncerra { [weak casca] in
            guard let casca else { return XCTFail("sem casca") }
            XCTAssertNil(marca.pendente(), "anotada antes da hora de apagar")
            casca.abrir()
            casca.irPara("painel")
            casca.recarregar()
            XCTAssertNil(casca.webView.url, "uma tela foi carregada no meio da saída")
            for pedido in [PedidoDaPonte.entrar, .enviar(operacao: Data()), .saida(.sair(vistas: 2))] {
                XCTAssertNotNil(casca.recusaDuranteASaida(pedido), "atendido no meio da saída: \(pedido)")
            }
            XCTAssertNil(casca.recusaDuranteASaida(.saida(.situacao)))
        }

        _ = await casca.atenderASaida(.sair(vistas: 2))

        XCTAssertFalse(casca.terminandoSaida)
        XCTAssertNil(casca.recusaDuranteASaida(.entrar))
    }

    func testAJanelaDeUmaContaNaoSaiComOAcessoDeOutra() async {
        let (casca, copia, entrada) = await montar(conta: "conta-b")
        casca.conta = "conta-a"
        var motivos: [SemSaida] = []
        casca.avisarSemSaida = { motivo, _ in motivos.append(motivo) }

        _ = await casca.atenderASaida(.sair(vistas: 2))

        XCTAssertEqual(motivos, [.contaMudou])
        XCTAssertEqual(copia.apagadas, [])
        XCTAssertEqual(casca.conta, "conta-b")
        XCTAssertFalse(casca.terminandoSaida)
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, [], "o aparelho da outra conta foi tocado")
    }

    func testSemContaOuComOAcessoRecusadoOPedidoDeSairDizPorQue() async {
        let (casca, copia, _) = await montar(conta: nil)
        var motivos: [SemSaida] = []
        casca.avisarSemSaida = { motivo, _ in motivos.append(motivo) }
        casca.confirmarSaida = { _, _ in
            XCTFail("perguntou sem conta")
            return false
        }

        await casca.confirmarSaidaNoMac()

        XCTAssertEqual(motivos, [.semConta])
        XCTAssertEqual(copia.apagadas, [])
    }

    func testComOChaveiroRecusadoOAvisoDizOQueFazer() async {
        let casca = Casca(
            pacote: Pacote(raiz: URL(fileURLWithPath: NSTemporaryDirectory())), servico: ServicoFalso(),
            entrada: EntradaTrancada(), dados: .nonPersistent(), copia: CopiaDeMentira(), abrirExterno: { _ in })
        var motivos: [SemSaida] = []
        casca.avisarSemSaida = { motivo, _ in motivos.append(motivo) }

        await casca.confirmarSaidaNoMac()

        XCTAssertEqual(motivos, [.acessoTrancado])
    }

    func testAFalhaPelaPerguntaDoMacNaoFicaCalada() async {
        let (casca, copia, entrada) = await montar()
        await entrada.negarSaida()
        casca.confirmarSaida = { _, _ in true }
        var motivos: [SemSaida] = []
        casca.avisarSemSaida = { motivo, _ in motivos.append(motivo) }

        await casca.confirmarSaidaNoMac()

        XCTAssertEqual(motivos, [.falhou])
        XCTAssertEqual(copia.apagadas, [])
    }
}

private actor EntradaTrancada: PortaDeEntrada {
    func conta() -> String? { nil }
    func situacao() -> SituacaoDoAcesso { SituacaoDoAcesso(.trancado) }
    func entrar() -> SituacaoDoAcesso { situacao() }
    func cancelar() -> SituacaoDoAcesso { situacao() }
    func contaGuardada() -> String? { nil }
    func encerrarNoServico() -> Bool { false }
    func sair() {}
}
