import Foundation
import ShellKit

/// O endereço de troca e renovação do serviço.
struct Emissao: Sendable {
    struct Tokens: Sendable {
        let acesso: String
        let renovacao: String
        let segundos: Double
        /// Só vêm na troca do código.
        let conta: String?
        let aparelho: String?
    }

    enum Resposta: Sendable {
        case tokens(Tokens)
        /// `invalid_grant`: a única resposta que encerra o acesso.
        case recusada
        /// 410 `conta_excluida`: não há mais conta para entrar de novo.
        case contaExcluida
        /// 403 `conta_suspensa`: o acesso continua guardado e volta se a pessoa desistir.
        case contaSuspensa
        case semInternet
        /// Sem resposta ou resposta que não serve: o serviço pode ter processado o pedido.
        case semResposta
    }

    static let naoAlcancou: Set<URLError.Code> = [
        .notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed,
        .dataNotAllowed, .internationalRoamingOff,
    ]

    /// O que o serviço fez com o pedido de encerrar o aparelho.
    enum Fim: Sendable { case encerrado, recusado, semResposta }

    private let endereco: URL
    private let encerramento: URL
    let aplicativo: URL
    let sessao: URLSession

    init(origem: URL, rede: URLSessionConfiguration) {
        self.endereco = origem.appendingPathComponent("oauth/oauth2/token")
        self.encerramento = origem.appendingPathComponent("oauth/aparelho/encerrar")
        self.aplicativo = origem.appendingPathComponent("api/aplicativo")
        rede.timeoutIntervalForRequest = 15
        rede.timeoutIntervalForResource = 15
        rede.waitsForConnectivity = false
        // Nem cookie nem cópia de resposta: a senha e o par não deixam rastro na sessão.
        rede.httpShouldSetCookies = false
        rede.httpCookieAcceptPolicy = .never
        rede.httpCookieStorage = nil
        rede.urlCache = nil
        rede.requestCachePolicy = .reloadIgnoringLocalCacheData
        self.sessao = URLSession(configuration: rede, delegate: SemDesvio(), delegateQueue: nil)
    }

    /// Encerra no serviço o aparelho dono deste acesso.
    func encerrarAparelho(_ acesso: String) async -> Fim {
        var pedido = URLRequest(url: encerramento)
        pedido.httpMethod = "POST"
        pedido.setValue("Bearer \(acesso)", forHTTPHeaderField: "authorization")
        // A saída espera por esta resposta: sem ela, segue.
        pedido.timeoutInterval = 8
        guard let (_, resposta) = try? await sessao.data(for: pedido) else { return .semResposta }
        switch (resposta as? HTTPURLResponse)?.statusCode {
        case 204: return .encerrado
        case 401: return .recusado
        default: return .semResposta
        }
    }

    func pedir(_ campos: [String: String]) async -> Resposta {
        var pedido = URLRequest(url: endereco)
        pedido.httpMethod = "POST"
        pedido.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "content-type")
        pedido.httpBody = Data(Self.formulario(campos).utf8)
        let dados: Data
        let resposta: URLResponse
        do {
            (dados, resposta) = try await sessao.data(for: pedido)
        } catch let erro as URLError where Self.naoAlcancou.contains(erro.code) {
            return .semInternet
        } catch let erro as NSError where erro.domain == NSPOSIXErrorDomain && erro.code == Int(EPERM) {
            return .semInternet
        } catch {
            return .semResposta
        }
        let status = (resposta as? HTTPURLResponse)?.statusCode
        guard let corpo = try? JSONSerialization.jsonObject(with: dados) as? [String: Any] else {
            return .semResposta
        }
        if status == 410, corpo["error"] as? String == "conta_excluida" { return .contaExcluida }
        if status == 403, corpo["error"] as? String == "conta_suspensa" { return .contaSuspensa }
        if status == 400, corpo["error"] as? String == "invalid_grant" { return .recusada }
        guard status == 200, let tokens = Self.ler(corpo) else { return .semResposta }
        return .tokens(tokens)
    }

    /// Um dia: o serviço emite acessos de uma hora. Mais que isto não é resposta dele.
    private static let vidaMaxima = 86_400.0
    private static let token = "[!-~]{1,4096}"
    private static let conta = "[A-Za-z0-9_-]{1,64}"
    private static let aparelho = "[A-Za-z0-9_-]{43}"

    /// Cada campo conferido no tipo e na faixa antes de chegar perto do Chaveiro. Um campo fora
    /// recusa a resposta inteira, e o que está guardado continua.
    private static func ler(_ corpo: [String: Any]) -> Tokens? {
        guard let acesso = texto(corpo["access_token"], como: token),
            let renovacao = texto(corpo["refresh_token"], como: token),
            (corpo["token_type"] as? String)?.lowercased() == "bearer",
            // Sim ou não também chega como `NSNumber`, e viraria 1 segundo.
            let vida = corpo["expires_in"] as? NSNumber, CFGetTypeID(vida) != CFBooleanGetTypeID(),
            vida.doubleValue >= 1, vida.doubleValue <= vidaMaxima,
            vida.doubleValue == vida.doubleValue.rounded(),
            corpo["scope"] == nil || corpo["scope"] is String
        else { return nil }
        // Conta e aparelho podem faltar na renovação; presentes, têm formato.
        let (daConta, doAparelho) = (corpo["account"], corpo["device_id"])
        let lidos = (texto(daConta, como: conta), texto(doAparelho, como: aparelho))
        guard daConta == nil || lidos.0 != nil, doAparelho == nil || lidos.1 != nil else { return nil }
        return Tokens(
            acesso: acesso, renovacao: renovacao, segundos: vida.doubleValue, conta: lidos.0,
            aparelho: lidos.1)
    }

    private static func texto(_ valor: Any?, como formato: String) -> String? {
        (valor as? String).flatMap { texto in
            Expressao.casa(texto, formato) ? texto : nil
        }
    }

    private static func formulario(_ campos: [String: String]) -> String {
        var livres = CharacterSet.alphanumerics
        livres.insert(charactersIn: "-._~")
        let codificar = { (texto: String) in texto.addingPercentEncoding(withAllowedCharacters: livres) ?? "" }
        return campos.sorted { $0.key < $1.key }.map { "\(codificar($0.key))=\(codificar($0.value))" }
            .joined(separator: "&")
    }
}

/// Um redirecionamento levaria a senha, o código ou o token a outro endereço.
final class SemDesvio: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
