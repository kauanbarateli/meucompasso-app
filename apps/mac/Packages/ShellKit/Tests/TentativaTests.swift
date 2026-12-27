import Foundation
import ShellKit
import XCTest

/// As regras de uma tentativa de entrada: PKCE, o pedido que vai ao navegador e o que conta
/// como resposta dele.
final class TentativaTests: XCTestCase {
    private let agora = Date(timeIntervalSince1970: 1_800_000_000)

    private func tentativa(porta: UInt16 = 43000) -> Tentativa {
        var semente: UInt8 = 0
        return Tentativa(porta: porta, agora: agora) { quantos in
            semente += 1
            return Data(repeating: semente, count: quantos)
        }
    }

    /// Exemplo do apêndice B da RFC 7636.
    func testODesafioEOResumoDoVerificador() {
        XCTAssertEqual(
            Tentativa.desafio(de: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    func testEstadoEVerificadorSaoSorteadosEDiferentes() {
        let uma = Tentativa(porta: 1, agora: agora)
        let outra = Tentativa(porta: 1, agora: agora)

        XCTAssertNotEqual(uma.estado, outra.estado)
        XCTAssertNotEqual(uma.verificador, outra.verificador)
        XCTAssertNotEqual(uma.estado, uma.verificador)
        for valor in [uma.estado, uma.verificador] {
            XCTAssertNotNil(valor.range(of: #"\A[A-Za-z0-9_-]{43}\z"#, options: .regularExpression), valor)
        }
        XCTAssertEqual(uma.desafio, Tentativa.desafio(de: uma.verificador))
    }

    /// O mesmo exemplo que o simulador em TypeScript lê.
    func testOPedidoTemOsCamposDoContrato() throws {
        let esperado = try XCTUnwrap(try contrato("pedido.mac.exemplo.json") as? [String: String])
        let tentativa = tentativa(porta: 43000)
        let endereco = tentativa.endereco(origem: URL(string: "https://servico.exemplo.invalid")!)

        XCTAssertEqual(endereco.scheme, "https")
        XCTAssertEqual(endereco.host, "servico.exemplo.invalid")
        XCTAssertEqual(endereco.path, "/oauth/oauth2/authorize")
        let itens = URLComponents(url: endereco, resolvingAgainstBaseURL: false)?.queryItems ?? []
        var campos: [String: String] = [:]
        for item in itens { campos[item.name] = item.value }
        XCTAssertEqual(campos.count, itens.count, "campo repetido")
        var fixos = esperado
        fixos["state"] = tentativa.estado
        fixos["code_challenge"] = tentativa.desafio
        XCTAssertEqual(campos, fixos)
    }

    func testEsperaRetornoSoNoProprioComputadorNaPortaDaTentativa() {
        XCTAssertEqual(tentativa(porta: 43000).retorno, "http://127.0.0.1:43000/retorno")
    }

    func testAceitaOCodigoComOEstadoDaTentativa() throws {
        let tentativa = tentativa()
        let retorno = try XCTUnwrap(try contrato("retorno.exemplo.json") as? [String: String])
        let codigo = try XCTUnwrap(retorno["code"])

        let leitura = tentativa.ler(
            alvo: "/retorno?code=\(codigo)&state=\(tentativa.estado)&iss=qualquer",
            host: "127.0.0.1:43000", agora: agora.addingTimeInterval(599))

        XCTAssertEqual(leitura, .codigo(codigo))
    }

    func testARecusaDaPessoaEncerraATentativa() {
        let tentativa = tentativa()

        let leitura = tentativa.ler(
            alvo: "/retorno?error=access_denied&state=\(tentativa.estado)", host: "127.0.0.1:43000",
            agora: agora)

        XCTAssertEqual(leitura, .recusado)
    }

    func testDepoisDeDezMinutosORetornoVenceu() {
        let tentativa = tentativa()

        let leitura = tentativa.ler(
            alvo: "/retorno?code=abc&state=\(tentativa.estado)", host: "127.0.0.1:43000",
            agora: agora.addingTimeInterval(601))

        XCTAssertEqual(leitura, .vencido)
    }

    func testIgnoraORetornoQueNaoEDestaTentativa() {
        let tentativa = tentativa()
        let certo = tentativa.estado
        let host = "127.0.0.1:43000"
        let casos: [(String, String, String?)] = [
            ("estado trocado", "/retorno?code=abc&state=\(String(certo.reversed()))", host),
            ("estado encurtado", "/retorno?code=abc&state=\(certo.dropLast())", host),
            ("sem estado", "/retorno?code=abc", host),
            ("estado repetido", "/retorno?code=abc&state=\(certo)&state=\(certo)", host),
            ("código repetido", "/retorno?code=abc&code=def&state=\(certo)", host),
            ("código vazio", "/retorno?code=&state=\(certo)", host),
            ("código e erro", "/retorno?code=abc&error=access_denied&state=\(certo)", host),
            ("sem código nem erro", "/retorno?state=\(certo)", host),
            ("outro caminho", "/outro?code=abc&state=\(certo)", host),
            ("caminho parecido", "/retorno/x?code=abc&state=\(certo)", host),
            ("endereço inteiro", "http://127.0.0.1:43000/retorno?code=abc&state=\(certo)", host),
            ("outro nome de máquina", "/retorno?code=abc&state=\(certo)", "localhost:43000"),
            ("nome que aponta para cá", "/retorno?code=abc&state=\(certo)", "exemplo.invalid:43000"),
            ("outra porta", "/retorno?code=abc&state=\(certo)", "127.0.0.1:43001"),
            ("sem Host", "/retorno?code=abc&state=\(certo)", nil),
        ]
        for (nome, alvo, host) in casos {
            XCTAssertEqual(tentativa.ler(alvo: alvo, host: host, agora: agora), .ignorado, nome)
        }
    }

    private func contrato(_ nome: String) throws -> Any {
        let arquivo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../../../contracts/autorizacao/v1/\(nome)").standardized
        return try JSONSerialization.jsonObject(with: Data(contentsOf: arquivo))
    }
}
