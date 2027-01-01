import Acesso
import CryptoKit
import Foundation
import ShellKit
import XCTest

/// Cofre de teste: o que o Chaveiro guardaria, na memória.
final class CofreNaMemoria: Cofre, @unchecked Sendable {
    private let trava = NSLock()
    private var itens: [String: Data] = [:]

    private var negados: Set<String> = []
    private var semGravar = false
    private var recusaAoPerguntar = false
    private var perguntas = 0
    private var tentadas: [String: Int] = [:]

    /// Como o Chaveiro depois de trocar uma versão assinada localmente: não deixa ler o que já
    /// estava, deixa regravar, e o regravado volta a abrir.
    func negarLeitura() { trava.withLock { negados = Set(itens.keys) } }
    func negarGravacao(_ negar: Bool) { trava.withLock { semGravar = negar } }
    /// Quantas vezes o macOS teria aberto um diálogo.
    var vezesQuePerguntou: Int { trava.withLock { perguntas } }
    /// A pessoa nega o diálogo.
    func negarAoPerguntar() { trava.withLock { recusaAoPerguntar = true } }
    func lerPerguntando(_ nome: String) throws -> Data? {
        try trava.withLock {
            perguntas += 1
            if recusaAoPerguntar { throw FalhaDoChaveiro(status: -128) }
            return itens[nome]
        }
    }
    func leituras(de nome: String) -> Int { trava.withLock { tentadas[nome, default: 0] } }

    func ler(_ nome: String) throws -> Data? {
        try trava.withLock {
            tentadas[nome, default: 0] += 1
            if negados.contains(nome) { throw FalhaDoChaveiro(status: -25293) }
            return itens[nome]
        }
    }
    func guardar(_ dados: Data, em nome: String) throws {
        try trava.withLock {
            if semGravar { throw FalhaDoChaveiro(status: -61) }
            negados.remove(nome)
            itens[nome] = dados
        }
    }
    func apagar(_ nome: String) throws { trava.withLock { itens[nome] = nil } }

    /// Tudo o que está guardado, em texto, para procurar o que não devia estar lá.
    var texto: String {
        trava.withLock { itens.values.map { String(decoding: $0, as: UTF8.self) }.joined(separator: "\n") }
    }
}

/// Um valor que o serviço de mentira anota para o teste ler.
final class Anotado: @unchecked Sendable {
    private let trava = NSLock()
    private var valor = ""
    func anotar(_ novo: String) { trava.withLock { valor = novo } }
    var texto: String { trava.withLock { valor } }
}

final class Relogio: @unchecked Sendable {
    private let trava = NSLock()
    private var valor = Date(timeIntervalSince1970: 1_800_000_000)

    var agora: Date { trava.withLock { valor } }
    func avancar(_ segundos: TimeInterval) { trava.withLock { valor.addTimeInterval(segundos) } }
}

/// O navegador de mentira: guarda o endereço que o app mandou abrir.
final class Navegador: @unchecked Sendable {
    private let trava = NSLock()
    private var abertos: [URL] = []
    private var voltas = 0

    var pedidos: [URL] { trava.withLock { abertos } }
    var vezesQueVoltou: Int { trava.withLock { voltas } }
    func abrir(_ endereco: URL) { trava.withLock { abertos.append(endereco) } }
    func voltou() { trava.withLock { voltas += 1 } }

    func campo(_ nome: String) throws -> String {
        let endereco = try XCTUnwrap(pedidos.last)
        let itens = URLComponents(url: endereco, resolvingAgainstBaseURL: false)?.queryItems
        return try XCTUnwrap(itens?.first { $0.name == nome }?.value, nome)
    }

    /// O que o navegador faz depois do aceite: um GET em 127.0.0.1. Devolve o status, ou nil
    /// quando ninguém está ouvindo.
    func voltar(_ busca: [String: String], para retorno: String? = nil, host: String? = nil) async throws -> Int? {
        var endereco = try XCTUnwrap(URLComponents(string: try retorno ?? campo("redirect_uri")))
        endereco.queryItems = busca.map { URLQueryItem(name: $0.key, value: $0.value) }
        var pedido = URLRequest(url: try XCTUnwrap(endereco.url))
        pedido.timeoutInterval = 3
        if let host { pedido.setValue(host, forHTTPHeaderField: "Host") }
        let sessao = URLSession(configuration: .ephemeral)
        defer { sessao.invalidateAndCancel() }
        do {
            let (_, resposta) = try await sessao.data(for: pedido)
            return (resposta as? HTTPURLResponse)?.statusCode
        } catch let erro as URLError where erro.code == .cannotConnectToHost {
            return nil
        }
    }
}

/// O serviço de mentira, no endereço de troca e renovação. Segue o contrato de `autorizacao/v1`
/// e o que o serviço de verdade faz com o reuso: repete o par dentro da folga, e fora dela
/// derruba a família.
final class Emissor: URLProtocol, @unchecked Sendable {
    struct Estado {
        var codigos: [String: (desafio: String, retorno: String, conta: String)] = [:]
        var renovacoes: [String: (conta: String, usada: Bool, resposta: Data?)] = [:]
        var pedidos: [[String: String]] = []
        var emitidos = 0
        var perderRespostas = 0
        var emAndamento = 0
        /// Quando há, é o que a renovação responde, com status 200.
        var respostaDeRenovacao: Data?
        /// Chamado quando um pedido de renovação chega, antes da resposta.
        var aoRenovar: (@Sendable () -> Void)?
        var semRede = false
        /// O cabeçalho de cada pedido de encerrar o aparelho.
        var encerramentos: [String] = []
        var falhaDoServico = false
        var contaExcluida = false
        var contaSuspensa = false
        var atraso: TimeInterval = 0
        /// Os pedidos às rotas do aplicativo, como chegaram.
        var doAplicativo: [DoAplicativo] = []
        /// Quando há, é o `data` de `/api/aplicativo/entrada`.
        var opcoesDaEntrada: Data?
        /// Quando há, é o que a rota do aplicativo responde, no lugar do código.
        var recusaDoAplicativo: (status: Int, corpo: String)?
        /// A conta que o código vale, e a que a rota diz. Diferentes só para o teste.
        var contaDoCodigo = "conta-a"
        var contaDita: String?
        /// O próximo pedido ao aplicativo fica sem resposta, até quem pediu desistir.
        var segurarOProximo = false
        var interrompidos = 0
    }

    struct DoAplicativo: Sendable {
        let caminho: String
        let metodo: String
        let cabecalhos: [String: String]
        let corpo: Data

        var campos: [String: Any] {
            (try? JSONSerialization.jsonObject(with: corpo)) as? [String: Any] ?? [:]
        }
    }

    private static let trava = NSLock()
    nonisolated(unsafe) private static var estado = Estado()

    static func zerar() { trava.withLock { estado = Estado() } }
    static func mudar<T>(_ mudanca: (inout Estado) -> T) -> T { trava.withLock { mudanca(&estado) } }
    static var pedidos: [[String: String]] { mudar { $0.pedidos } }
    static var renovacoesPedidas: Int { pedidos.filter { $0["grant_type"] == "refresh_token" }.count }

    /// Registra o código que o aceite daria para o pedido que o navegador recebeu.
    static func autorizar(_ navegador: Navegador, conta: String, codigo: String) throws {
        let desafio = try navegador.campo("code_challenge")
        let retorno = try navegador.campo("redirect_uri")
        mudar { $0.codigos[codigo] = (desafio, retorno, conta) }
    }

    static func aparelho(_ conta: String, _ instalacao: String) -> String {
        base64url(Data(SHA256.hash(data: Data("aparelho/v1\n\(conta)\n\(instalacao)".utf8))))
    }

    private static func base64url(_ dados: Data) -> String {
        dados.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    private var segurado = false
    override func stopLoading() {
        if segurado { Self.mudar { $0.interrompidos += 1 } }
    }

    override func startLoading() {
        // O corpo chega num fluxo, que só se lê uma vez.
        let recebido = corpo()
        let caminho = request.url?.path

        if let caminho, caminho.hasPrefix("/api/aplicativo/") { return doAplicativo(caminho, recebido) }

        // Só o formulário se lê como busca: outro texto ali derruba o processo dos testes.
        var campos: [String: String] = [:]
        if request.value(forHTTPHeaderField: "content-type") == "application/x-www-form-urlencoded" {
            var busca = URLComponents()
            busca.percentEncodedQuery = String(decoding: recebido, as: UTF8.self)
            for item in busca.queryItems ?? [] { campos[item.name] = item.value }
        }

        if caminho == "/oauth/aparelho/encerrar" {
            let acesso = request.value(forHTTPHeaderField: "authorization") ?? ""
            if Self.mudar({ $0.semRede }) {
                client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
                return
            }
            Self.mudar { $0.encerramentos.append(acesso) }
            let resposta = HTTPURLResponse(
                url: request.url!, statusCode: 204, httpVersion: nil, headerFields: nil)!
            client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
            return
        }

        let (status, dados, erro, atraso) = Self.mudar { estado -> (Int, Data, URLError?, TimeInterval) in
            estado.pedidos.append(campos)
            if estado.semRede { return (0, Data(), URLError(.notConnectedToInternet), 0) }
            if estado.falhaDoServico { return (503, Data("{}".utf8), nil, 0) }
            if estado.contaExcluida { return (410, Data(#"{"error":"conta_excluida"}"#.utf8), nil, 0) }
            if estado.contaSuspensa { return (403, Data(#"{"error":"conta_suspensa"}"#.utf8), nil, 0) }
            guard caminho == "/oauth/oauth2/token", request.httpMethod == "POST" else {
                return (404, Data("{}".utf8), nil, 0)
            }
            let recusa = Data(#"{"error":"invalid_grant"}"#.utf8)
            var resposta: Data
            switch campos["grant_type"] {
            case "authorization_code":
                guard let pedido = campos["code"].flatMap({ estado.codigos.removeValue(forKey: $0) }),
                    Tentativa.desafio(de: campos["code_verifier"] ?? "") == pedido.desafio,
                    campos["redirect_uri"] == pedido.retorno,
                    let instalacao = campos["installation_id"], instalacao.count == 43
                else { return (400, recusa, nil, 0) }
                resposta = Self.emitir(&estado, conta: pedido.conta, instalacao: instalacao)
            case "refresh_token":
                estado.aoRenovar?()
                if let resposta = estado.respostaDeRenovacao { return (200, resposta, nil, 0) }
                if estado.emAndamento > 0 {
                    estado.emAndamento -= 1
                    return (400, recusa, nil, 0)
                }
                let token = campos["refresh_token"] ?? ""
                guard let anterior = estado.renovacoes[token] else { return (400, recusa, nil, 0) }
                if anterior.usada {
                    guard let repetida = anterior.resposta else { return (400, recusa, nil, 0) }
                    resposta = repetida
                } else {
                    resposta = Self.emitir(&estado, conta: anterior.conta, instalacao: nil)
                    estado.renovacoes[token] = (anterior.conta, true, resposta)
                }
            default: return (400, recusa, nil, 0)
            }
            if estado.perderRespostas > 0 {
                estado.perderRespostas -= 1
                return (0, Data(), URLError(.timedOut), 0)
            }
            return (200, resposta, nil, estado.atraso)
        }

        if atraso > 0 { Thread.sleep(forTimeInterval: atraso) }
        if let erro {
            client?.urlProtocol(self, didFailWithError: erro)
            return
        }
        let http = HTTPURLResponse(
            url: request.url!, statusCode: status, httpVersion: "HTTP/1.1",
            headerFields: ["content-type": "application/json"])!
        client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: dados)
        client?.urlProtocolDidFinishLoading(self)
    }

    /// As rotas do ADR 0141: conferem a senha lá e devolvem um código para a troca de sempre.
    private func doAplicativo(_ caminho: String, _ recebido: Data) {
        let pedido = DoAplicativo(
            caminho: caminho, metodo: request.httpMethod ?? "",
            cabecalhos: Dictionary(
                uniqueKeysWithValues: (request.allHTTPHeaderFields ?? [:]).map { ($0.key.lowercased(), $0.value) }),
            corpo: recebido)
        segurado = Self.mudar { estado in
            guard estado.segurarOProximo else { return false }
            estado.segurarOProximo = false
            estado.doAplicativo.append(pedido)
            return true
        }
        if segurado { return }
        let (status, dados, semRede, atraso) = Self.mudar { estado -> (Int, Data, Bool, TimeInterval) in
            estado.doAplicativo.append(pedido)
            if estado.semRede { return (0, Data(), true, 0) }
            if let recusa = estado.recusaDoAplicativo {
                return (recusa.status, Data(recusa.corpo.utf8), false, estado.atraso)
            }
            var data: [String: Any] = [:]
            switch caminho {
            case "/api/aplicativo/entrada":
                data = estado.opcoesDaEntrada
                    .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
                    ?? ["cadastro": "aberto", "textos": [["documento": "termos", "versao": 2]]]
            case "/api/aplicativo/entrar", "/api/aplicativo/criar-conta":
                let codigo = "codigo-do-app-\(estado.doAplicativo.count)"
                estado.codigos[codigo] = (
                    pedido.campos["code_challenge"] as? String ?? "", "http://127.0.0.1:49152/retorno",
                    estado.contaDoCodigo)
                data = ["codigo": codigo, "conta": estado.contaDita ?? estado.contaDoCodigo]
            case "/api/aplicativo/recuperar-senha": break
            default: return (404, Data("{}".utf8), false, 0)
            }
            let corpo = try! JSONSerialization.data(withJSONObject: ["data": data])
            return (200, corpo, false, estado.atraso)
        }
        if atraso > 0 { Thread.sleep(forTimeInterval: atraso) }
        if semRede {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let http = HTTPURLResponse(
            url: request.url!, statusCode: status, httpVersion: "HTTP/1.1",
            headerFields: ["content-type": "application/json"])!
        client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: dados)
        client?.urlProtocolDidFinishLoading(self)
    }

    private static func emitir(_ estado: inout Estado, conta: String, instalacao: String?) -> Data {
        estado.emitidos += 1
        let n = estado.emitidos
        estado.renovacoes["renovacao-\(n)"] = (conta, false, nil)
        var corpo: [String: Any] = [
            "access_token": "acesso-\(n)", "token_type": "Bearer", "expires_in": 3600,
            "refresh_token": "renovacao-\(n)", "scope": "openid offline_access",
        ]
        if let instalacao {
            corpo["account"] = conta
            corpo["device_id"] = aparelho(conta, instalacao)
        }
        return try! JSONSerialization.data(withJSONObject: corpo, options: .sortedKeys)
    }

    private func corpo() -> Data {
        if let corpo = request.httpBody { return corpo }
        guard let fluxo = request.httpBodyStream else { return Data() }
        fluxo.open()
        defer { fluxo.close() }
        var dados = Data()
        var parte = [UInt8](repeating: 0, count: 4096)
        while fluxo.hasBytesAvailable {
            let lidos = fluxo.read(&parte, maxLength: parte.count)
            if lidos <= 0 { break }
            dados.append(parte, count: lidos)
        }
        return dados
    }
}
