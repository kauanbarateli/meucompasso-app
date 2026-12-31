import CryptoKit
import XCTest

@testable import Atualizacao

private let sistema = OperatingSystemVersion(majorVersion: 14, minorVersion: 0, patchVersion: 0)

private func resumo(_ dados: Data) -> String {
    SHA256.hash(data: dados).map { String(format: "%02x", $0) }.joined()
}

/// A chave de teste nasce em cada prova e não sai da memória.
private struct Publicador {
    let chave = Curve25519.Signing.PrivateKey()
    let bytes = Data("pacote sintético da versão nova".utf8)

    var publica: String { chave.publicKey.rawRepresentation.base64EncodedString() }

    func pacote(_ versao: String, compilacao: Int = 1, sistemaMinimo: String = "13.3",
                url: String = "https://versoes.invalid/app.dmg") throws -> PacoteDaVersao {
        PacoteDaVersao(
            versao: versao, compilacao: compilacao, url: try XCTUnwrap(URL(string: url)), tamanho: bytes.count,
            sha256: resumo(bytes), assinatura: try chave.signature(for: bytes), sistemaMinimo: sistemaMinimo)
    }

    func envelope(_ lista: ListaDeVersoes) throws -> Data {
        let dados = try JSONEncoder().encode(lista)
        return try JSONSerialization.data(withJSONObject: [
            "lista": dados.base64EncodedString(),
            "assinatura": try chave.signature(for: dados).base64EncodedString(),
        ])
    }

    func configuracao() throws -> ConfiguracaoDaAtualizacao {
        try XCTUnwrap(ConfiguracaoDaAtualizacao(endereco: "https://versoes.invalid/lista.json", chave: publica))
    }
}

private final class ServidorDeVersoes: URLProtocol, @unchecked Sendable {
    enum Resposta {
        case dados(Data)
        case desvio(String)
    }
    private static let trava = NSLock()
    nonisolated(unsafe) private static var respostas: [String: Resposta] = [:]
    nonisolated(unsafe) private static var pedidos: [String] = []

    static func servir(_ novas: [String: Resposta]) {
        trava.withLock { (respostas, pedidos) = (novas, []) }
    }

    static var pedidosFeitos: [String] { trava.withLock { pedidos } }

    static var sessao: URLSessionConfiguration {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServidorDeVersoes.self]
        return sessao
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let resposta = Self.trava.withLock {
            Self.pedidos.append(url.absoluteString)
            return Self.respostas[url.absoluteString]
        }
        switch resposta {
        case .dados(let dados):
            let http = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: dados)
            client?.urlProtocolDidFinishLoading(self)
        case .desvio(let destino):
            let http = HTTPURLResponse(
                url: url, statusCode: 302, httpVersion: nil, headerFields: ["Location": destino])!
            client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: URL(string: destino)!), redirectResponse: http)
            client?.urlProtocol(self, didFailWithError: URLError(.cancelled))
        case nil:
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
        }
    }
}

final class AtualizacaoTests: XCTestCase {
    func testSemChaveOuSemEnderecoOAppNaoProcura() {
        let publicador = Publicador()
        let endereco = "https://versoes.invalid/lista.json"
        XCTAssertNil(ConfiguracaoDaAtualizacao(endereco: endereco, chave: ""))
        XCTAssertNil(ConfiguracaoDaAtualizacao(endereco: endereco, chave: nil))
        XCTAssertNil(ConfiguracaoDaAtualizacao(endereco: "", chave: publicador.publica))
        XCTAssertNil(ConfiguracaoDaAtualizacao(endereco: nil, chave: publicador.publica))
        XCTAssertNil(ConfiguracaoDaAtualizacao(endereco: endereco, chave: "nao-e-chave"))
        XCTAssertNil(
            ConfiguracaoDaAtualizacao(endereco: "http://versoes.invalid/lista.json", chave: publicador.publica),
            "só HTTPS")
    }

    func testSoOMesmoDominioEmHTTPSServe() throws {
        let configuracao = try Publicador().configuracao()
        let aceita = { (texto: String) in configuracao.aceita(URL(string: texto)!) }
        XCTAssertTrue(aceita("https://VERSOES.invalid:443/app.dmg"))
        XCTAssertFalse(aceita("http://versoes.invalid/app.dmg"))
        XCTAssertFalse(aceita("https://outro.invalid/app.dmg"))
        XCTAssertFalse(aceita("https://versoes.invalid.outro.invalid/app.dmg"))
        XCTAssertFalse(aceita("https://versoes.invalid:8443/app.dmg"))
        XCTAssertFalse(aceita("https://a@versoes.invalid/app.dmg"))
    }

    func testAListaSoEAceitaComAAssinaturaDela() throws {
        let publicador = Publicador()
        let lista = ListaDeVersoes(serie: 3, estavel: try publicador.pacote("0.2.0"))
        let envelope = try publicador.envelope(lista)
        XCTAssertEqual(try ListaDeVersoes.ler(envelope, chave: publicador.chave.publicKey), lista)

        XCTAssertThrowsError(try ListaDeVersoes.ler(envelope, chave: Curve25519.Signing.PrivateKey().publicKey)) {
            XCTAssertEqual($0 as? FalhaDaAtualizacao, .assinaturaDaLista)
        }
        // Trocado o conteúdo, a assinatura antiga não vale.
        var aberto = try XCTUnwrap(JSONSerialization.jsonObject(with: envelope) as? [String: String])
        let outra = ListaDeVersoes(serie: 3, estavel: try publicador.pacote("9.9.9"))
        aberto["lista"] = try JSONEncoder().encode(outra).base64EncodedString()
        XCTAssertThrowsError(
            try ListaDeVersoes.ler(JSONSerialization.data(withJSONObject: aberto), chave: publicador.chave.publicKey)
        ) { XCTAssertEqual($0 as? FalhaDaAtualizacao, .assinaturaDaLista) }
    }

    /// O mesmo exemplo que a ferramenta de publicar segue.
    func testLeOExemploDoContrato() throws {
        let exemplo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../../../contracts/atualizacao/v1/lista.exemplo.json").standardized
        let lista = try JSONDecoder().decode(ListaDeVersoes.self, from: Data(contentsOf: exemplo))
        XCTAssertEqual(lista.formato, ListaDeVersoes.formato)
        XCTAssertEqual(lista.estavel.numero, Versao("0.2.0", compilacao: 2))
        XCTAssertEqual(lista.estavel.assinatura.count, 64)
        XCTAssertNil(lista.teste)
    }

    func testSoVersaoMaiorEOCanalDeTesteComecaDesligado() throws {
        let publicador = Publicador()
        let atual = try XCTUnwrap(Versao("0.9.0", compilacao: 1))
        let lista = ListaDeVersoes(
            serie: 1, estavel: try publicador.pacote("0.10.0"), teste: try publicador.pacote("0.11.0"))
        XCTAssertEqual(lista.oferta(para: atual, canalDeTeste: false, sistema: sistema)?.versao, "0.10.0")
        XCTAssertEqual(lista.oferta(para: atual, canalDeTeste: true, sistema: sistema)?.versao, "0.11.0")
        // A versão retirada: a lista volta a apontar a anterior, e quem já está na nova não desce.
        let nova = try XCTUnwrap(Versao("0.11.0", compilacao: 1))
        XCTAssertNil(lista.oferta(para: nova, canalDeTeste: false, sistema: sistema))
        // A mesma versão recompilada é nova.
        let recompilada = ListaDeVersoes(serie: 2, estavel: try publicador.pacote("0.9.0", compilacao: 2))
        XCTAssertNotNil(recompilada.oferta(para: atual, canalDeTeste: false, sistema: sistema))
        let exigente = ListaDeVersoes(serie: 3, estavel: try publicador.pacote("1.0.0", sistemaMinimo: "15.0"))
        XCTAssertNil(exigente.oferta(para: atual, canalDeTeste: false, sistema: sistema))
    }

    func testOPacoteAlteradoERecusado() throws {
        let publicador = Publicador()
        let pacote = try publicador.pacote("0.2.0")
        let arquivo = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: arquivo) }
        let conferir = { (dados: Data, dito: PacoteDaVersao) throws in
            try dados.write(to: arquivo)
            try BuscadorDeVersoes.conferir(arquivo, com: dito, chave: publicador.chave.publicKey)
        }
        XCTAssertNoThrow(try conferir(publicador.bytes, pacote))

        var trocado = publicador.bytes
        trocado[0] ^= 1
        XCTAssertThrowsError(try conferir(trocado, pacote), "mesmo tamanho, outro conteúdo")
        XCTAssertThrowsError(try conferir(publicador.bytes + Data([0]), pacote), "tamanho")
        // Resumo refeito por quem alterou: sem a chave, a assinatura não confere.
        let refeito = PacoteDaVersao(
            versao: pacote.versao, compilacao: pacote.compilacao, url: pacote.url, tamanho: trocado.count,
            sha256: resumo(trocado), assinatura: pacote.assinatura, sistemaMinimo: pacote.sistemaMinimo)
        XCTAssertThrowsError(try conferir(trocado, refeito), "assinatura")
    }

    func testBaixaAListaEOPacoteDoMesmoDominio() async throws {
        let publicador = Publicador()
        let configuracao = try publicador.configuracao()
        let pacote = try publicador.pacote("0.2.0")
        let lista = ListaDeVersoes(serie: 1, estavel: pacote)
        ServidorDeVersoes.servir([
            "https://versoes.invalid/lista.json": .dados(try publicador.envelope(lista)),
            "https://versoes.invalid/app.dmg": .dados(publicador.bytes),
        ])
        let buscador = BuscadorDeVersoes(sessao: ServidorDeVersoes.sessao)
        let lida = try await buscador.lista(configuracao)
        XCTAssertEqual(lida, lista)
        let destino = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: destino) }
        try await buscador.pacote(pacote, de: configuracao, para: destino)
        XCTAssertEqual(try Data(contentsOf: destino), publicador.bytes)
    }

    func testNaoSegueRedirecionamentoParaOutroDominio() async throws {
        let publicador = Publicador()
        let configuracao = try publicador.configuracao()
        ServidorDeVersoes.servir([
            "https://versoes.invalid/lista.json": .desvio("https://outro.invalid/lista.json")
        ])
        let buscador = BuscadorDeVersoes(sessao: ServidorDeVersoes.sessao)
        do {
            _ = try await buscador.lista(configuracao)
            XCTFail("o desvio foi seguido")
        } catch {}
        XCTAssertEqual(ServidorDeVersoes.pedidosFeitos, ["https://versoes.invalid/lista.json"])
    }

    func testOPacoteDeOutroDominioNemEPedido() async throws {
        let publicador = Publicador()
        ServidorDeVersoes.servir([:])
        let pacote = try publicador.pacote("0.2.0", url: "https://outro.invalid/app.dmg")
        do {
            try await BuscadorDeVersoes(sessao: ServidorDeVersoes.sessao).pacote(
                pacote, de: try publicador.configuracao(),
                para: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
            XCTFail("baixou de outro domínio")
        } catch { XCTAssertEqual(error as? FalhaDaAtualizacao, .enderecoRecusado) }
        XCTAssertEqual(ServidorDeVersoes.pedidosFeitos, [])
    }

    func testAAnteriorSoSaiQuandoAVersaoNovaLeuOsDados() throws {
        let arquivos = FileManager.default
        let pasta = arquivos.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? arquivos.removeItem(at: pasta) }
        let app = pasta.appendingPathComponent("Instalado.app", isDirectory: true)
        try arquivos.createDirectory(at: app, withIntermediateDirectories: true)
        try Data("binário".utf8).write(to: app.appendingPathComponent("conteudo"))
        let troca = TrocaDeVersao(pasta: pasta)
        let velha = try XCTUnwrap(Versao("0.1.0", compilacao: 1))
        let nova = try XCTUnwrap(Versao("0.2.0", compilacao: 2))
        try troca.guardarAnterior(app, de: velha, para: nova)
        let anterior = try XCTUnwrap(troca.anterior)
        XCTAssertEqual(try Data(contentsOf: anterior.appendingPathComponent("conteudo")), Data("binário".utf8))

        // Quem não trocou, ou voltou, mantém a cópia.
        troca.concluir(velha)
        XCTAssertNotNil(troca.anterior)
        troca.concluir(nova)
        XCTAssertNil(troca.anterior)
        XCTAssertFalse(arquivos.fileExists(atPath: anterior.path))
    }
}
