import Acesso
import CryptoKit
import Foundation
import ShellKit
import XCTest

/// A porta que ouve o navegador voltar, falada byte a byte, como outro programa a falaria.
extension AcessoTests {
    /// Manda as partes, com uma pausa entre elas, e devolve o que veio. Nulo: fechou calada.
    private static func falar(porta: UInt16, _ partes: [String], pausa: TimeInterval = 0) async -> String? {
        await Task.detached {
            let conexao = socket(AF_INET, SOCK_STREAM, 0)
            defer { close(conexao) }
            var ligado: Int32 = 1
            setsockopt(conexao, SOL_SOCKET, SO_NOSIGPIPE, &ligado, socklen_t(MemoryLayout<Int32>.size))
            var prazo = timeval(tv_sec: 10, tv_usec: 0)
            setsockopt(conexao, SOL_SOCKET, SO_RCVTIMEO, &prazo, socklen_t(MemoryLayout<timeval>.size))
            var destino = sockaddr_in()
            destino.sin_family = sa_family_t(AF_INET)
            destino.sin_port = porta.bigEndian
            destino.sin_addr.s_addr = inet_addr("127.0.0.1")
            let aberta = withUnsafePointer(to: &destino) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    connect(conexao, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            guard aberta == 0 else { return nil }
            for parte in partes {
                if parte.withCString({ send(conexao, $0, strlen($0), 0) }) < 0 { break }
                if pausa > 0 { usleep(useconds_t(pausa * 1_000_000)) }
            }
            var (resposta, bloco) = (Data(), [UInt8](repeating: 0, count: 4096))
            while true {
                let lidos = recv(conexao, &bloco, bloco.count, 0)
                if lidos <= 0 { break }
                resposta.append(contentsOf: bloco.prefix(lidos))
            }
            return resposta.isEmpty ? nil : String(decoding: resposta, as: UTF8.self)
        }.value
    }

    /// Uma tentativa aberta, com um código que a troca aceitaria.
    private func tentativa() async throws -> (acesso: Acesso, porta: UInt16, linha: String, host: String) {
        let acesso = acesso()
        _ = await acesso.entrar()
        try Emissor.autorizar(navegador, conta: "conta-a", codigo: "codigo-1")
        let retorno = try XCTUnwrap(URLComponents(string: try navegador.campo("redirect_uri")))
        let porta = UInt16(try XCTUnwrap(retorno.port))
        let estado = try navegador.campo("state")
        return (acesso, porta, "GET /retorno?code=codigo-1&state=\(estado) HTTP/1.1\r\n", "Host: 127.0.0.1:\(porta)\r\n")
    }

    /// A volta certa começa a troca, e o teste só acaba depois dela. Uma troca que sobra chega ao
    /// serviço de mentira do teste seguinte e gasta o código dele: a entrada de lá falha.
    @discardableResult
    private func voltarCerto(_ acesso: Acesso, porta: UInt16, _ pedido: String) async throws -> String {
        let veio = await Self.falar(porta: porta, [pedido])
        let resposta = try XCTUnwrap(veio)
        XCTAssertTrue(resposta.hasPrefix("HTTP/1.1 200"), resposta)
        _ = try await esperar(acesso, .conectado)
        return resposta
    }

    private func continuaEsperando(_ acesso: Acesso, _ caso: String) async {
        let situacao = await acesso.situacao()
        XCTAssertEqual(situacao.estado, .entrando, caso)
        XCTAssertTrue(Emissor.pedidos.isEmpty, caso)
    }

    func testCabecalhoAcimaDoLimiteERecusadoMesmoQuandoTermina() async throws {
        let (acesso, porta, linha, host) = try await tentativa()
        // Em dois pedaços, cada um abaixo do limite, e o segundo termina o cabeçalho.
        let primeiro = linha + host + "X-Enchimento: " + String(repeating: "a", count: 15_000)
        let segundo = String(repeating: "a", count: 3_000) + "\r\n\r\n"

        let resposta = await Self.falar(porta: porta, [primeiro, segundo], pausa: 0.3)

        XCTAssertNil(resposta)
        await continuaEsperando(acesso, "cabeçalho enorme")
        try await voltarCerto(acesso, porta: porta, linha + host + "\r\n")
    }

    func testSoGetValeNoRetorno() async throws {
        let (acesso, porta, linha, host) = try await tentativa()

        for metodo in ["POST", "HEAD", "OPTIONS", "PUT", "get"] {
            let outra = metodo + linha.dropFirst(3)
            let resposta = await Self.falar(porta: porta, [outra + host + "\r\n"])
            XCTAssertNil(resposta, metodo)
        }

        await continuaEsperando(acesso, "outro método")
    }

    func testConexaoLentaDeVerdadeEFechadaENaoTiraOLugarDaBoa() async throws {
        let (acesso, porta, linha, host) = try await tentativa()
        let inicio = Date()
        // Um byte por segundo: nunca para de mandar, e nunca termina.
        async let lenta = Self.falar(porta: porta, "GET /ret".map(String.init), pausa: 1)

        try await Task.sleep(for: .milliseconds(1_200))
        await continuaEsperando(acesso, "com a lenta pendurada")
        let resposta = await lenta

        XCTAssertNil(resposta)
        XCTAssertLessThan(Date().timeIntervalSince(inicio), 12)
        try await voltarCerto(acesso, porta: porta, linha + host + "\r\n")
    }

    func testPedidoDeOutraOrigemDoNavegadorEIgnorado() async throws {
        let (acesso, porta, linha, host) = try await tentativa()
        let deFora = [
            "Origin: https://outro.exemplo.invalid\r\n", "Origin: null\r\n",
            "Origin: http://127.0.0.1:\(porta)\r\n",
            "Sec-Fetch-Mode: cors\r\n", "Sec-Fetch-Mode: no-cors\r\n",
            "Sec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: iframe\r\n", "sec-fetch-dest: image\r\n",
        ]

        for cabecalho in deFora {
            let resposta = await Self.falar(porta: porta, [linha + host + cabecalho + "\r\n"])
            XCTAssertEqual(resposta?.hasPrefix("HTTP/1.1 404"), true, cabecalho)
        }

        await continuaEsperando(acesso, "outra origem")
        // A volta de verdade é uma navegação, vinda de outro site.
        let navegacao = "Sec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: document\r\nSec-Fetch-Site: cross-site\r\n"
        try await voltarCerto(acesso, porta: porta, linha + host + navegacao + "\r\n")
    }

    func testAPaginaDeRetornoLimpaOProprioEnderecoENaoCarregaNada() async throws {
        // Quem responde é o acesso: ele precisa continuar vivo até o fim.
        let (acesso, porta, linha, host) = try await tentativa()

        let resposta = try await voltarCerto(acesso, porta: porta, linha + host + "\r\n")

        let roteiro = #"history.replaceState(null,"","/retorno")"#
        XCTAssertTrue(resposta.contains("<script>\(roteiro)</script>"), resposta)
        let resumo = Data(SHA256.hash(data: Data(roteiro.utf8))).base64EncodedString()
        XCTAssertTrue(
            resposta.contains(
                "Content-Security-Policy: default-src 'none'; script-src 'sha256-\(resumo)'; style-src 'unsafe-inline'\r\n"),
            resposta)
        XCTAssertTrue(resposta.contains("Referrer-Policy: no-referrer\r\n"))
        for externo in ["http://", "https://", "src=", "href=", "@import", "url("] {
            XCTAssertFalse(resposta.contains(externo), externo)
        }
        for segredo in ["codigo-1", try navegador.campo("state")] {
            XCTAssertFalse(resposta.contains(segredo), "a resposta não repete o endereço")
        }
    }
}
