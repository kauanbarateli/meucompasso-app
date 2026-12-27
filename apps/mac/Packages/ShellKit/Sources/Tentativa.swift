import CryptoKit
import Foundation

/// Uma tentativa de entrada pelo navegador do sistema: o que vai para ele e o que conta como
/// resposta. O estado e o verificador ficam só na memória, enquanto a tentativa vale.
public struct Tentativa: Sendable {
    /// Como o serviço conhece o app de Mac, na lista fechada dele.
    public static let aplicativo = "app-mac"
    public static let validade: TimeInterval = 600

    public enum Leitura: Equatable, Sendable {
        case codigo(String)
        case recusado
        case falhou
        case vencido
        /// Não é desta tentativa: ela continua esperando.
        case ignorado
    }

    public let porta: UInt16
    public let estado: String
    public let verificador: String
    private let criada: Date

    public init(porta: UInt16, agora: Date, sortear: (Int) -> Data = Tentativa.sortear) {
        self.porta = porta
        self.criada = agora
        self.estado = Self.base64url(sortear(32))
        self.verificador = Self.base64url(sortear(32))
    }

    /// Bytes do gerador do sistema, próprio para segredo.
    public static func sortear(_ quantos: Int) -> Data {
        var gerador = SystemRandomNumberGenerator()
        return Data((0..<quantos).map { _ in UInt8.random(in: .min ... .max, using: &gerador) })
    }

    public static func base64url(_ dados: Data) -> String {
        dados.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    public static func desafio(de verificador: String) -> String {
        base64url(Data(SHA256.hash(data: Data(verificador.utf8))))
    }

    public var desafio: String { Self.desafio(de: verificador) }

    /// Só no próprio computador, pelo número e não pelo nome.
    public var retorno: String { "http://127.0.0.1:\(porta)/retorno" }

    /// O pedido de autorização. Endereço fica no histórico do navegador: nada daqui fala da
    /// conta nem deste computador.
    public func endereco(origem: URL) -> URL {
        var endereco = URLComponents(url: origem, resolvingAgainstBaseURL: false)!
        endereco.path = "/oauth/oauth2/authorize"
        endereco.queryItems = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: Self.aplicativo),
            URLQueryItem(name: "redirect_uri", value: retorno),
            URLQueryItem(name: "scope", value: "openid offline_access"),
            URLQueryItem(name: "state", value: estado),
            URLQueryItem(name: "code_challenge", value: desafio),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
        ]
        return endereco.url!
    }

    /// Lê o que chegou na porta. `alvo` é o caminho com a busca, como veio na primeira linha.
    public func ler(alvo: String, host: String?, agora: Date) -> Leitura {
        // Outro nome no Host é página de fora tentando alcançar este computador.
        guard host == "127.0.0.1:\(porta)", alvo.hasPrefix("/retorno?"),
            let campos = URLComponents(string: alvo)?.queryItems
        else { return .ignorado }
        let valores = { (nome: String) in campos.filter { $0.name == nome }.map { $0.value ?? "" } }
        let (estados, codigos, erros) = (valores("state"), valores("code"), valores("error"))
        guard estados == [estado], codigos.count + erros.count == 1 else { return .ignorado }
        if codigos.first == "" { return .ignorado }
        guard agora.timeIntervalSince(criada) <= Self.validade else { return .vencido }
        if let codigo = codigos.first { return .codigo(codigo) }
        return erros == ["access_denied"] ? .recusado : .falhou
    }
}
