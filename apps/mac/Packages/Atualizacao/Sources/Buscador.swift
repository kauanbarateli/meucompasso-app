import CryptoKit
import Foundation

/// De onde vem a lista e com que chave ela é conferida. Sai da compilação.
public struct ConfiguracaoDaAtualizacao: @unchecked Sendable {
    public let lista: URL
    public let chave: Curve25519.Signing.PublicKey

    /// Nulo quando falta o endereço ou a chave, ou quando não servem: o app não procura nada.
    public init?(endereco: String?, chave: String?) {
        guard let endereco, let url = URL(string: endereco), Self.seguro(url),
            let chave, let bytes = Data(base64Encoded: chave),
            let publica = try? Curve25519.Signing.PublicKey(rawRepresentation: bytes)
        else { return nil }
        (lista, self.chave) = (url, publica)
    }

    static func seguro(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && !(url.host() ?? "").isEmpty
            && url.user() == nil && url.password() == nil
    }

    /// HTTPS, no mesmo domínio e porta do endereço compilado: nem o pacote nem um
    /// redirecionamento levam a outro lugar.
    public func aceita(_ url: URL) -> Bool {
        Self.seguro(url) && url.host()?.lowercased() == lista.host()?.lowercased()
            && (url.port ?? 443) == (lista.port ?? 443)
    }
}

/// Baixa a lista e o pacote. Sem cookie, sem cache e sem sair do domínio.
public struct BuscadorDeVersoes: Sendable {
    /// Uma lista tem poucas centenas de bytes: o que passar disso não é lista.
    private static let tamanhoDaLista = 64 * 1024

    private let sessao: URLSession

    public init(sessao: URLSessionConfiguration = .ephemeral) {
        sessao.requestCachePolicy = .reloadIgnoringLocalCacheData
        sessao.httpShouldSetCookies = false
        sessao.urlCache = nil
        self.sessao = URLSession(configuration: sessao)
    }

    public func lista(_ configuracao: ConfiguracaoDaAtualizacao) async throws -> ListaDeVersoes {
        let guarda = Guarda(configuracao)
        guard let recebido = try? await sessao.data(from: configuracao.lista, delegate: guarda) else {
            throw guarda.recusou ? FalhaDaAtualizacao.enderecoRecusado : .semServidor
        }
        let (dados, resposta) = recebido
        try conferir(resposta, guarda)
        guard dados.count <= Self.tamanhoDaLista else { throw FalhaDaAtualizacao.listaIlegivel }
        return try ListaDeVersoes.ler(dados, chave: configuracao.chave)
    }

    /// Só deixa no destino o pacote que confere por inteiro.
    public func pacote(
        _ pacote: PacoteDaVersao, de configuracao: ConfiguracaoDaAtualizacao, para destino: URL
    ) async throws {
        guard configuracao.aceita(pacote.url) else { throw FalhaDaAtualizacao.enderecoRecusado }
        let guarda = Guarda(configuracao)
        guard let recebido = try? await sessao.download(from: pacote.url, delegate: guarda) else {
            throw guarda.recusou ? FalhaDaAtualizacao.enderecoRecusado : .semServidor
        }
        let (baixado, resposta) = recebido
        let arquivos = FileManager.default
        defer { try? arquivos.removeItem(at: baixado) }
        try conferir(resposta, guarda)
        try Self.conferir(baixado, com: pacote, chave: configuracao.chave)
        try arquivos.createDirectory(at: destino.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? arquivos.removeItem(at: destino)
        try arquivos.moveItem(at: baixado, to: destino)
    }

    /// Tamanho, resumo e assinatura, nesta ordem, antes de qualquer coisa abrir o arquivo.
    public static func conferir(
        _ arquivo: URL, com pacote: PacoteDaVersao, chave: Curve25519.Signing.PublicKey
    ) throws {
        let atributos = try? FileManager.default.attributesOfItem(atPath: arquivo.path)
        guard (atributos?[.size] as? NSNumber)?.intValue == pacote.tamanho,
            let dados = try? Data(contentsOf: arquivo, options: .mappedIfSafe),
            SHA256.hash(data: dados).map({ String(format: "%02x", $0) }).joined() == pacote.sha256.lowercased(),
            chave.isValidSignature(pacote.assinatura, for: dados)
        else { throw FalhaDaAtualizacao.pacoteDiferente }
    }

    private func conferir(_ resposta: URLResponse, _ guarda: Guarda) throws {
        guard !guarda.recusou, let http = resposta as? HTTPURLResponse, let url = http.url,
            guarda.configuracao.aceita(url)
        else { throw FalhaDaAtualizacao.enderecoRecusado }
        guard http.statusCode == 200 else { throw FalhaDaAtualizacao.semServidor }
    }

    /// Um por pedido. O sistema chama o delegado numa fila dele.
    private final class Guarda: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        let configuracao: ConfiguracaoDaAtualizacao
        private let trava = NSLock()
        private var houveRecusa = false

        init(_ configuracao: ConfiguracaoDaAtualizacao) { self.configuracao = configuracao }

        var recusou: Bool { trava.withLock { houveRecusa } }

        func urlSession(
            _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest
        ) async -> URLRequest? {
            guard let url = request.url, configuracao.aceita(url) else {
                trava.withLock { houveRecusa = true }
                return nil
            }
            return request
        }
    }
}
