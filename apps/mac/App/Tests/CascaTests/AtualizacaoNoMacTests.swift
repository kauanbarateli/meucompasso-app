import AppKit
import Atualizacao
import CryptoKit
import DadosLocais
import ShellKit
import XCTest

@testable import Casca

/// O servidor de versões sintético: a lista assinada e o pacote que o teste publicar.
private final class Publicacao: URLProtocol, @unchecked Sendable {
    private static let trava = NSLock()
    nonisolated(unsafe) private static var arquivos: [String: Data] = [:]

    static func publicar(_ caminho: String, _ dados: Data?) {
        trava.withLock { arquivos[caminho] = dados }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let dados = Self.trava.withLock({ Self.arquivos[url.path()] }) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        let http = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: dados)
        client?.urlProtocolDidFinishLoading(self)
    }
}

@MainActor
private final class CopiaComFila: CopiaNaCasca {
    var pendentes: Int? = 2
    private(set) var apagadas: [String] = []

    func contaMudou(de anterior: String?, para nova: String?) {}
    func situacao(tela: Int) -> RespostaDoServico { RespostaDoServico(.dados(Data("{}".utf8))) }
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico { situacao(tela: tela) }
    func pendencias(de titular: String) -> Int? { pendentes }
    func apagar(de titular: String) async throws { apagadas.append(titular) }
}

@MainActor
final class AtualizacaoNoMacTests: XCTestCase {
    /// Nasce em cada prova e não é gravada.
    private let chave = Curve25519.Signing.PrivateKey()
    private let pacote = Data("pacote sintético".utf8)
    private var pasta = URL(fileURLWithPath: "/")
    private var preferencias = UserDefaults.standard
    private var dominio = ""
    private var abertos: [URL] = []
    private var encerramentos = 0

    override func setUp() async throws {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let app = pasta.appendingPathComponent("Instalado.app", isDirectory: true)
        try FileManager.default.createDirectory(at: app, withIntermediateDirectories: true)
        dominio = "atualizacao-\(UUID().uuidString)"
        preferencias = try XCTUnwrap(UserDefaults(suiteName: dominio))
        (abertos, encerramentos) = ([], 0)
    }

    override func tearDown() async throws {
        preferencias.removePersistentDomain(forName: dominio)
        try? FileManager.default.removeItem(at: pasta)
    }

    private func publicar(serie: Int, estavel: String, teste: String? = nil, pacotePublicado: Data? = nil) throws {
        let descrever = { (versao: String) throws -> PacoteDaVersao in
            PacoteDaVersao(
                versao: versao, compilacao: 1, url: URL(string: "https://versoes.invalid/app.dmg")!,
                tamanho: self.pacote.count,
                sha256: SHA256.hash(data: self.pacote).map { String(format: "%02x", $0) }.joined(),
                assinatura: try self.chave.signature(for: self.pacote), sistemaMinimo: "13.3")
        }
        let lista = try JSONEncoder().encode(
            ListaDeVersoes(serie: serie, estavel: try descrever(estavel), teste: try teste.map(descrever)))
        Publicacao.publicar("/lista.json", try JSONSerialization.data(withJSONObject: [
            "lista": lista.base64EncodedString(),
            "assinatura": try chave.signature(for: lista).base64EncodedString(),
        ]))
        Publicacao.publicar("/app.dmg", pacotePublicado ?? pacote)
    }

    private func montar(versao: String = "0.1.0", conta: String? = "conta-a") async throws
        -> (Casca, CopiaComFila, AtualizacaoNoMac)
    {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Publicacao.self]
        let configuracao = try XCTUnwrap(ConfiguracaoDaAtualizacao(
            endereco: "https://versoes.invalid/lista.json",
            chave: chave.publicKey.rawRepresentation.base64EncodedString()))
        let atualizacao = AtualizacaoNoMac(
            configuracao: configuracao, pasta: pasta, atual: try XCTUnwrap(Versao(versao, compilacao: 1)),
            app: pasta.appendingPathComponent("Instalado.app"), preferencias: preferencias,
            buscador: BuscadorDeVersoes(sessao: sessao))
        atualizacao.abrirPacote = { [unowned self] url in
            abertos.append(url)
            return true
        }
        atualizacao.encerrar = { [unowned self] in encerramentos += 1 }
        let copia = CopiaComFila()
        let entrada = EntradaFalsa()
        if let conta { await entrada.conectar(conta) }
        let casca = Casca(
            pacote: Pacote(raiz: pasta), servico: ServicoFalso(), entrada: entrada, dados: .nonPersistent(),
            copia: copia, abrirExterno: { _ in })
        casca.atualizacao = atualizacao
        return (casca, copia, atualizacao)
    }

    private func resposta(_ resposta: RespostaDoServico) throws -> NSDictionary {
        guard case .dados(let dados) = resposta.resultado else {
            XCTFail("sem dados: \(resposta.resultado)")
            return [:]
        }
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: dados) as? NSDictionary)
    }

    func testBaixaConfereGuardaAAnteriorEAbreOPacoteSemTocarNasPendencias() async throws {
        try publicar(serie: 1, estavel: "0.2.0")
        let (casca, copia, atualizacao) = try await montar()
        let anunciado = try resposta(await casca.atenderAAtualizacao(.situacao))
        XCTAssertEqual(anunciado, ["versao": "0.2.0", "adiada": false])

        _ = try resposta(await casca.atenderAAtualizacao(.atualizar))
        XCTAssertEqual(abertos.count, 1)
        XCTAssertEqual(try Data(contentsOf: try XCTUnwrap(abertos.first)), pacote)
        XCTAssertEqual(encerramentos, 1)
        XCTAssertNotNil(atualizacao.versaoAnterior)
        XCTAssertEqual(copia.apagadas, [])

        // A versão nova, na mesma pasta: a fila está lá, e só então a anterior sai.
        let (nova, _, seguinte) = try await montar(versao: "0.2.0")
        await nova.conferirVersao()
        XCTAssertNil(seguinte.versaoAnterior)
    }

    func testAVersaoNovaQueNaoLeOsDadosMantemAAnterior() async throws {
        try publicar(serie: 1, estavel: "0.2.0")
        let (casca, _, _) = try await montar()
        _ = await casca.atenderAAtualizacao(.atualizar)

        let (nova, copia, seguinte) = try await montar(versao: "0.2.0")
        copia.pendentes = nil
        var avisadas: [URL] = []
        nova.avisarDadosNaoLidos = { url, _ in avisadas.append(url) }
        await nova.conferirVersao()

        XCTAssertNotNil(seguinte.versaoAnterior)
        XCTAssertEqual(avisadas, [seguinte.versaoAnterior].compactMap { $0 })
    }

    func testNuncaAbreOPacoteComEnvioOuSaidaEmAndamento() async throws {
        try publicar(serie: 1, estavel: "0.2.0")
        let (casca, _, _) = try await montar()
        let recusado = { () async -> Bool in
            if case .falha = await casca.atenderAAtualizacao(.atualizar).resultado { return true }
            return false
        }
        casca.enviando = 1
        var recusou = await recusado()
        XCTAssertTrue(recusou, "envio da fila")
        casca.enviando = 0
        casca.enviosDoDrive = { 1 }
        recusou = await recusado()
        XCTAssertTrue(recusou, "arquivo do Drive")
        casca.enviosDoDrive = { 0 }
        let marca = SaidaEmAndamento(pasta: pasta.appendingPathComponent("marca", isDirectory: true))
        try marca.anotar("conta-a", confirmadas: 2, apagando: false)
        casca.marcaDaSaida = marca
        recusou = await recusado()
        XCTAssertTrue(recusou, "saída por terminar")

        XCTAssertEqual(abertos, [])
        XCTAssertEqual(encerramentos, 0)
    }

    func testComAFilaIlegivelNadaETrocado() async throws {
        try publicar(serie: 1, estavel: "0.2.0")
        let (casca, copia, atualizacao) = try await montar()
        copia.pendentes = nil

        let motivo = await atualizacao.atualizar()

        XCTAssertNotNil(motivo)
        XCTAssertEqual(abertos, [])
        XCTAssertNil(atualizacao.versaoAnterior)
        withExtendedLifetime(casca) {}
    }

    func testOPacoteAlteradoNaoEAberto() async throws {
        try publicar(serie: 1, estavel: "0.2.0", pacotePublicado: Data("pacote adulterado".utf8))
        let (casca, _, atualizacao) = try await montar()

        let motivo = await atualizacao.atualizar()

        XCTAssertEqual(motivo, "O pacote baixado não passou na conferência. Nada foi trocado.")
        XCTAssertEqual(abertos, [])
        XCTAssertEqual(encerramentos, 0)
        withExtendedLifetime(casca) {}
    }

    func testAVersaoRetiradaNaoEInstaladaEAListaVelhaERecusada() async throws {
        try publicar(serie: 5, estavel: "0.3.0")
        let (casca, _, atualizacao) = try await montar()
        let achada = await atualizacao.procurar()
        XCTAssertEqual(achada, .nova("0.3.0"))

        // Retirada: o canal volta à anterior, com série maior.
        try publicar(serie: 6, estavel: "0.1.0")
        let motivo = await atualizacao.atualizar()
        XCTAssertEqual(motivo, "Não há versão nova.")
        XCTAssertEqual(abertos, [])

        // Quem devolve a lista de antes da retirada não é ouvido.
        try publicar(serie: 5, estavel: "0.3.0")
        let repetida = await atualizacao.procurar()
        XCTAssertEqual(repetida, .falhou)
        XCTAssertNil(atualizacao.disponivel)
        withExtendedLifetime(casca) {}
    }

    func testDepoisAdiaEOCanalDeTesteComecaDesligado() async throws {
        try publicar(serie: 1, estavel: "0.1.0", teste: "0.2.0")
        let (casca, _, atualizacao) = try await montar()
        XCTAssertFalse(atualizacao.canalDeTeste)
        let semNovidade = await atualizacao.procurar()
        XCTAssertEqual(semNovidade, .emDia)

        atualizacao.canalDeTeste = true
        _ = await casca.atenderAAtualizacao(.situacao)
        let adiada = try resposta(await casca.atenderAAtualizacao(.adiar))
        XCTAssertEqual(adiada, ["versao": "0.2.0", "adiada": true])

        // Procurando pelo menu, o aviso volta.
        await casca.procurarAtualizacao()
        XCTAssertFalse(atualizacao.adiada)
    }

    func testSemConfiguracaoNaoHaVersaoNemPedido() async throws {
        let (casca, _, _) = try await montar()
        casca.atualizacao = nil
        let situacao = try resposta(await casca.atenderAAtualizacao(.situacao))
        XCTAssertEqual(situacao, ["versao": NSNull(), "adiada": false])
    }
}
