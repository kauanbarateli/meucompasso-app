import Foundation
import ShellKit

/// Onde está o serviço e com que conta entrar. Só a compilação de ensaio traz este arquivo:
/// a entrada de verdade é de MC02-02, pelo navegador do sistema.
public struct ConfiguracaoDoServico: Codable, Sendable {
    public let endereco: URL
    public let email: String
    public let senha: String

    public init(endereco: URL, email: String, senha: String) {
        self.endereco = endereco
        self.email = email
        self.senha = senha
    }

    enum CodingKeys: String, CodingKey { case endereco = "api", email, senha }
}

/// O que cada pedido declara de si, para o serviço dizer se ainda é compatível.
public struct VersoesDoApp: Sendable {
    public let app: String
    public let contrato: Int

    public init(app: String, contrato: Int) {
        self.app = app
        self.contrato = contrato
    }
}

/// A API pela rede nativa. O cookie da sessão fica só na memória deste objeto e nunca entra na
/// página.
public actor ClienteDaAPI: Servico {
    private static let semInternet = ResultadoDoServico.falha(
        codigo: "sem_internet", mensagem: "Sem internet. Confira a conexão e tente de novo.")
    private static let semResposta = ResultadoDoServico.falha(
        codigo: "sem_resposta", mensagem: "Sem resposta. Confira a conexão e tente de novo.")
    /// A sessão não é a desta tela: ela precisa passar pela entrada antes de pedir de novo.
    private static let outraTela = ResultadoDoServico.falha(
        codigo: "sem_sessao", mensagem: "Entre de novo para continuar.")
    private static let naoAlcancou: Set<URLError.Code> = [
        .notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed,
        .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff,
    ]

    private let configuracao: ConfiguracaoDoServico
    private let versoes: VersoesDoApp
    private let origem: String
    private let sessao: URLSession
    /// Depois de `app_desatualizado`, nada mais é enviado até o app ser trocado.
    private var desatualizado: ResultadoDoServico?
    /// A conta da sessão, dita pela entrada. Sessão e conta vivem só na memória, juntas.
    private var contaDaSessao: String?
    /// A conta do que a tela atual já mostra. Vai em todo pedido dela, mesmo que a sessão
    /// passe a ser de outra: quem recusa então é o serviço.
    private var contaDaTela: String?
    private var tela = 0

    public init?(
        configuracao: ConfiguracaoDoServico, versoes: VersoesDoApp,
        sessao: URLSessionConfiguration = .ephemeral
    ) {
        let endereco = configuracao.endereco
        guard let esquema = endereco.scheme, let host = endereco.host,
            esquema == "https" || (esquema == "http" && ["127.0.0.1", "localhost"].contains(host))
        else { return nil }
        self.configuracao = configuracao
        self.versoes = versoes
        self.origem = "\(esquema)://\(host)" + (endereco.port.map { ":\($0)" } ?? "")
        // Sem resposta neste tempo, a tela devolve o controle. O mesmo prazo do navegador.
        sessao.timeoutIntervalForRequest = 15
        sessao.timeoutIntervalForResource = 15
        sessao.waitsForConnectivity = false
        self.sessao = URLSession(configuration: sessao, delegate: SemRedirecionar(), delegateQueue: nil)
    }

    public func consultar(_ nome: String, parametros: [String: String] = [:], tela: Int) async
        -> RespostaDoServico
    {
        var caminho = "/api/v1/consultas/\(nome)"
        if !parametros.isEmpty {
            var busca = URLComponents()
            busca.queryItems = parametros.sorted { $0.key < $1.key }.map {
                URLQueryItem(name: $0.key, value: $0.value)
            }
            caminho += "?" + (busca.percentEncodedQuery ?? "")
        }
        return await autenticado(pedido("GET", caminho), tela: tela, chave: "data")
    }

    /// Sem sessão, entra antes de dizer. A tela que pergunta fica presa à conta respondida: se
    /// a sessão passar a ser de outra, nada dela é lido nem gravado por essa tela.
    public func conta(tela: Int) async -> RespostaDoServico {
        guard abrirTela(tela) else { return RespostaDoServico(Self.outraTela) }
        if contaDaSessao == nil, case .failure(let recusada) = await entrar() { return recusada.falha }
        guard tela == self.tela, let conta = contaDaSessao, contaDaTela == nil || contaDaTela == conta
        else { return RespostaDoServico(Self.outraTela) }
        contaDaTela = conta
        return RespostaDoServico(.conta(conta))
    }

    /// Falso para pedido de uma tela que já foi trocada. Tela nova não herda a conta.
    private func abrirTela(_ tela: Int) -> Bool {
        guard tela >= self.tela else { return false }
        if tela > self.tela { (self.tela, contaDaTela) = (tela, nil) }
        return true
    }

    public func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico {
        if let desatualizado { return RespostaDoServico(desatualizado) }
        let resposta = await autenticado(
            pedido("POST", "/api/v1/comandos", operacao), tela: tela, chave: "receipt")
        if case .falha("app_desatualizado", _) = resposta.resultado { desatualizado = resposta.resultado }
        return resposta
    }

    private func pedido(_ metodo: String, _ caminho: String, _ corpo: Data? = nil) -> URLRequest {
        var pedido = URLRequest(url: URL(string: origem + caminho)!)
        pedido.httpMethod = metodo
        pedido.setValue(versoes.app, forHTTPHeaderField: "x-app-version")
        pedido.setValue(String(versoes.contrato), forHTTPHeaderField: "x-app-contract")
        if let corpo {
            // O serviço só aceita escrita com cookie vinda da própria origem.
            pedido.setValue(origem, forHTTPHeaderField: "origin")
            pedido.setValue("application/json", forHTTPHeaderField: "content-type")
            pedido.httpBody = corpo
        }
        return pedido
    }

    /// Sem sessão, entra com a conta de ensaio e repete uma vez. Repetir um envio é seguro: a
    /// operação é a mesma. Se a entrada for de outra conta, nada da tela vai para ela.
    private func autenticado(_ pedido: URLRequest, tela: Int, chave: String) async
        -> RespostaDoServico
    {
        guard abrirTela(tela) else { return RespostaDoServico(Self.outraTela) }

        var conta = contaDaTela ?? contaDaSessao
        var resposta = await fazer(comConta(pedido, conta), chave: chave)
        if case .falha("sem_sessao", _) = resposta.resultado {
            let entrada = await entrar()
            let nova: String
            switch entrada {
            case .success(let conta): nova = conta
            case .failure(let recusada): return recusada.falha
            }
            guard tela == self.tela, contaDaTela == nil || contaDaTela == nova else {
                return RespostaDoServico(Self.outraTela, hora: resposta.hora)
            }
            conta = nova
            resposta = await fazer(comConta(pedido, conta), chave: chave)
        }
        switch resposta.resultado {
        case .dados, .recibo:
            // O pedido fica preso à conta com que saiu. Se, enquanto ele estava fora, a sessão
            // ou a tela passaram a ser de outra, o que voltou não é para ninguém ver.
            guard tela == self.tela, conta == contaDaSessao, contaDaTela == nil || contaDaTela == conta
            else { return RespostaDoServico(Self.outraTela, hora: resposta.hora) }
            contaDaTela = conta
        case .conta, .falha: break
        }
        return resposta
    }

    private func comConta(_ pedido: URLRequest, _ conta: String?) -> URLRequest {
        var pedido = pedido
        pedido.setValue(conta, forHTTPHeaderField: "x-app-account")
        return pedido
    }

    private func entrar() async -> Result<String, FalhaDaEntrada> {
        let credenciais = ["email": configuracao.email, "senha": configuracao.senha]
        guard let corpo = try? JSONSerialization.data(withJSONObject: credenciais) else {
            return .failure(FalhaDaEntrada(falha: RespostaDoServico(Self.semResposta)))
        }
        let resposta = await fazer(pedido("POST", "/api/entrar", corpo), chave: "data")
        guard case .dados(let dados) = resposta.resultado else {
            return .failure(FalhaDaEntrada(falha: resposta))
        }
        // Sem a conta, nenhum pedido com o cookie seria aceito.
        guard let objeto = try? JSONSerialization.jsonObject(with: dados) as? [String: Any],
            let conta = objeto["conta"] as? String
        else {
            return .failure(FalhaDaEntrada(falha: RespostaDoServico(Self.semResposta, hora: resposta.hora)))
        }
        contaDaSessao = conta
        return .success(conta)
    }

    private struct FalhaDaEntrada: Error {
        let falha: RespostaDoServico
    }

    private func fazer(_ pedido: URLRequest, chave: String) async -> RespostaDoServico {
        let dados: Data
        let resposta: URLResponse
        do {
            (dados, resposta) = try await sessao.data(for: pedido)
        } catch let erro as URLError where Self.naoAlcancou.contains(erro.code) {
            return RespostaDoServico(Self.semInternet)
        } catch let erro as NSError where erro.domain == NSPOSIXErrorDomain && erro.code == Int(EPERM) {
            // Rede barrada para este app, por filtro ou isolamento: nada saiu do Mac.
            return RespostaDoServico(Self.semInternet)
        } catch {
            return RespostaDoServico(Self.semResposta)
        }
        let http = resposta as? HTTPURLResponse
        return RespostaDoServico(
            interpretar(dados, status: http?.statusCode, chave: chave),
            hora: http?.value(forHTTPHeaderField: "Date").flatMap(Self.instante))
    }

    /// O cabeçalho `Date` de HTTP, em ISO 8601.
    private static func instante(_ data: String) -> String? {
        let leitor = DateFormatter()
        leitor.locale = Locale(identifier: "en_US_POSIX")
        leitor.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return leitor.date(from: data).map { ISO8601DateFormatter().string(from: $0) }
    }

    private func interpretar(_ dados: Data, status: Int?, chave: String) -> ResultadoDoServico {
        guard let status, let corpo = try? JSONSerialization.jsonObject(with: dados) as? [String: Any]
        else { return Self.semResposta }
        guard (200..<300).contains(status) else {
            guard let erro = corpo["error"] as? [String: Any], let codigo = erro["code"] as? String,
                let mensagem = erro["message"] as? String
            else { return Self.semResposta }
            return .falha(codigo: codigo, mensagem: mensagem)
        }
        guard let valor = corpo[chave],
            let json = try? JSONSerialization.data(
                withJSONObject: valor, options: [.fragmentsAllowed, .withoutEscapingSlashes])
        else { return Self.semResposta }
        return chave == "receipt" ? .recibo(json) : .dados(json)
    }
}

/// Um redirecionamento levaria o envelope, ou a senha, a outro endereço.
private final class SemRedirecionar: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
