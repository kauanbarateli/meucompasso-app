import CryptoKit
import Foundation
import Network

/// Ouve o navegador voltar, só em 127.0.0.1 e numa porta que o sistema escolhe. Vive o tempo de
/// uma tentativa: quem o abriu o fecha no retorno, no cancelamento e no prazo.
final class Retorno: Sendable {
    struct Pagina: Sendable {
        let status: Int
        let texto: String
    }

    typealias Leitor = @Sendable (_ alvo: String, _ host: String?) async -> Pagina

    /// O cabeçalho do navegador cabe com folga; o que passar disso não é ele.
    private static let limite = 16_384

    private let escuta: NWListener
    let porta: UInt16

    private init(escuta: NWListener, porta: UInt16) {
        self.escuta = escuta
        self.porta = porta
    }

    static func abrir(_ ler: @escaping Leitor) async throws -> Retorno {
        let parametros = NWParameters.tcp
        parametros.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        let escuta = try NWListener(using: parametros)
        let fila = DispatchQueue(label: "retorno")
        escuta.newConnectionHandler = { conexao in
            conexao.start(queue: fila)
            // Quem conecta e não manda nada não segura a conexão.
            fila.asyncAfter(deadline: .now() + 5) { conexao.cancel() }
            receber(conexao, Data(), ler)
        }
        let porta = try await withCheckedThrowingContinuation { (pronta: CheckedContinuation<UInt16, any Error>) in
            escuta.stateUpdateHandler = { estado in
                switch estado {
                case .ready:
                    escuta.stateUpdateHandler = nil
                    pronta.resume(returning: escuta.port?.rawValue ?? 0)
                case .failed(let erro), .waiting(let erro):
                    escuta.stateUpdateHandler = nil
                    escuta.cancel()
                    pronta.resume(throwing: erro)
                default: break
                }
            }
            escuta.start(queue: fila)
        }
        return Retorno(escuta: escuta, porta: porta)
    }

    /// Volta quando a porta já não aceita ninguém.
    func fechar() async {
        await withCheckedContinuation { (fechada: CheckedContinuation<Void, Never>) in
            escuta.stateUpdateHandler = { [escuta] estado in
                guard case .cancelled = estado else { return }
                escuta.stateUpdateHandler = nil
                fechada.resume()
            }
            escuta.cancel()
        }
    }

    private static func receber(_ conexao: NWConnection, _ antes: Data, _ ler: @escaping Leitor) {
        conexao.receive(minimumIncompleteLength: 1, maximumLength: limite) { parte, _, acabou, erro in
            let dados = antes + (parte ?? Data())
            // O limite vale também para o cabeçalho que termina.
            guard let fim = dados.range(of: Data("\r\n\r\n".utf8)), fim.upperBound <= limite else {
                if acabou || erro != nil || dados.count >= limite { return conexao.cancel() }
                return receber(conexao, dados, ler)
            }
            let linhas = String(decoding: dados, as: UTF8.self).components(separatedBy: "\r\n")
            let primeira = linhas[0].split(separator: " ")
            guard primeira.count == 3, primeira[0] == "GET" else { return conexao.cancel() }
            let alvo = String(primeira[1])
            let hosts = linhas.dropFirst().filter { $0.lowercased().hasPrefix("host:") }
                .map { $0.dropFirst(5).trimmingCharacters(in: .whitespaces) }
            let host = hosts.count == 1 ? hosts[0] : nil
            let abertura = ehAbertura(linhas.dropFirst())
            Task {
                let pagina = abertura ? await ler(alvo, host) : Pagina(status: 404, texto: "Este endereço não vale mais.")
                conexao.send(
                    content: resposta(pagina), isComplete: true,
                    completion: .contentProcessed { _ in conexao.cancel() })
            }
        }
    }

    /// A volta de verdade é o navegador abrindo uma página: não leva `Origin`, e o que ele diz do
    /// pedido é a navegação de um documento. Busca de script ou de imagem de outro site não é.
    private static func ehAbertura(_ cabecalhos: ArraySlice<String>) -> Bool {
        let valores = { (nome: String) in
            cabecalhos.filter { $0.lowercased().hasPrefix("\(nome):") }
                .map { $0.dropFirst(nome.count + 1).trimmingCharacters(in: .whitespaces).lowercased() }
        }
        return valores("origin").isEmpty && valores("sec-fetch-mode").allSatisfy { $0 == "navigate" }
            && valores("sec-fetch-dest").allSatisfy { $0 == "document" }
    }

    /// Troca o endereço, que traz o código, por um limpo. É o único roteiro da página, e a
    /// política só deixa rodar este.
    private static let roteiro = #"history.replaceState(null,"","/retorno")"#

    private static func resposta(_ pagina: Pagina) -> Data {
        let resumo = Data(SHA256.hash(data: Data(roteiro.utf8))).base64EncodedString()
        let corpo = Data(
            """
            <!doctype html><html lang="pt-BR"><meta charset="utf-8">\
            <meta name="viewport" content="width=device-width, initial-scale=1">\
            <meta name="color-scheme" content="light dark"><title>Entrada</title>\
            <body style="font: 16px/1.5 -apple-system, sans-serif; max-width: 32rem; \
            margin: 20vh auto; padding: 0 1.5rem"><h1 style="font-size: 1.25rem">\(pagina.texto)</h1>\
            <p>Pode fechar esta janela e voltar ao aplicativo.</p><script>\(roteiro)</script></body></html>
            """.utf8)
        let linha = pagina.status == 200 ? "200 OK" : "404 Not Found"
        let cabecalho = [
            "HTTP/1.1 \(linha)", "Content-Type: text/html; charset=utf-8",
            "Content-Length: \(corpo.count)", "Cache-Control: no-store", "Referrer-Policy: no-referrer",
            "Content-Security-Policy: default-src 'none'; script-src 'sha256-\(resumo)'; style-src 'unsafe-inline'",
            "Connection: close",
        ]
        return Data((cabecalho.joined(separator: "\r\n") + "\r\n\r\n").utf8) + corpo
    }
}
