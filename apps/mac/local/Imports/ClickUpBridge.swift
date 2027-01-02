import Foundation
import LocalAuthentication
import Security

// ADR 0153. O transporte não aceita URL, cabeçalhos ou parâmetros de sessão da página.
private enum Rejection: Error { case invalid, locked }

package struct ClickUpCall: Sendable, CustomStringConvertible, CustomDebugStringConvertible {
    fileprivate let action: String
    fileprivate let account: String?
    fileprivate let key: String?
    fileprivate let url: URL
    fileprivate let method: String
    fileprivate let body: String?
    package var description: String { "ClickUpCall" }
    package var debugDescription: String { description }

    package init(_ fields: [String: Any]) throws {
        guard let action = fields["action"] as? String else { throw Rejection.invalid }
        self.action = action
        key = fields["chave"] as? String
        account = fields["conta"] as? String
        var path = "/api/v2/user"
        if action == "conectar" {
            guard fields.count == 2, key != nil else { throw Rejection.invalid }
        } else {
            guard let account, Self.validAccount(account) else { throw Rejection.invalid }
        }
        if action == "pedir" {
            guard fields.count == 3, let request = fields["pedido"] as? [String: Any], request.count == 3,
                  let verb = request["metodo"] as? String, ["GET", "PUT", "POST"].contains(verb),
                  let relative = request["caminho"] as? String,
                  verb == "GET" ? request["corpo"] is NSNull : request["corpo"] is String
            else { throw Rejection.invalid }
            method = verb
            body = request["corpo"] as? String
            path = relative
        } else {
            guard fields.count == 2, action == "conectar" || action == "desconectar" else { throw Rejection.invalid }
            method = "GET"
            body = nil
        }
        guard path.hasPrefix("/api/v2/"), !path.contains("#"),
              let decoded = path.removingPercentEncoding, !decoded.contains(".."),
              !decoded.contains("\\"), !decoded.contains("://"), !decoded.contains("//"),
              decoded.rangeOfCharacter(from: .controlCharacters) == nil,
              let url = URL(string: "https://api.clickup.com" + path),
              url.scheme == "https", url.host == "api.clickup.com", url.port == nil,
              url.user == nil, url.password == nil, url.path.hasPrefix("/api/v2/"),
              !url.path.contains("%") else { throw Rejection.invalid }
        self.url = url
    }

    fileprivate static func validAccount(_ id: String) -> Bool {
        id.wholeMatch(of: /[0-9]{1,32}/) != nil
    }
}

protocol ClickUpKeys: Sendable {
    func read(_ account: String) throws -> Data?
    func write(_ data: Data, for account: String) throws
    func remove(_ account: String) throws
}

// Nenhuma alternativa em arquivo ou nos Ajustes se a assinatura não autorizar o Chaveiro.
struct DeviceKeys: ClickUpKeys {
    let service: String
    func query(_ account: String) -> [CFString: Any] {
        let context = LAContext()
        context.interactionNotAllowed = true
        return [kSecClass: kSecClassGenericPassword, kSecAttrService: service,
                kSecAttrAccount: account, kSecUseDataProtectionKeychain: true,
                kSecAttrSynchronizable: false, kSecUseAuthenticationContext: context]
    }
    func read(_ account: String) throws -> Data? {
        var query = query(account)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = value as? Data else { throw Rejection.locked }
        return data
    }
    func write(_ data: Data, for account: String) throws {
        var query = query(account)
        let attrs: [CFString: Any] = [kSecValueData: data,
                                     kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            query.merge(attrs) { _, new in new }
            status = SecItemAdd(query as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Rejection.locked }
    }
    func remove(_ account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Rejection.locked }
    }
}

private final class FixedOrigin: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

package struct ClickUpReply: Sendable {
    let state: String
    let status: Int
    let body: String
    let retry: String?
    let reset: String?

    init(_ state: String, status: Int = 0, body: String = "", retry: String? = nil, reset: String? = nil) {
        self.state = state
        self.status = status
        self.body = body
        self.retry = retry
        self.reset = reset
    }
    package var fields: [String: Any] {
        if state != "resposta" { return ["situacao": state] }
        return ["situacao": state, "status": status, "corpo": body,
                "retryAfter": (retry as Any?) ?? NSNull(), "rateLimitReset": (reset as Any?) ?? NSNull()]
    }
}

package actor ClickUpBridge {
    private let keys: any ClickUpKeys
    private let session: URLSession
    private var paused = false
    private var active: [UUID: Task<ClickUpReply, Never>] = [:]

    package init(service: String) {
        let config = URLSessionConfiguration.ephemeral
        #if PROVA_LOCAL
        config.protocolClasses = [ClickUpFixture.self]
        self.init(keys: trialKeys(service: service), config: config)
        #else
        // A escolha é da assinatura. Recusa de acesso nunca troca de Chaveiro.
        if let task = SecTaskCreateFromSelf(nil),
           SecTaskCopyValueForEntitlement(task, "com.apple.application-identifier" as CFString, nil) is String {
            self.init(keys: DeviceKeys(service: service), config: config)
        } else {
            self.init(keys: BoundClickUpKeys(service: service), config: config)
        }
        #endif
    }

    init(keys: any ClickUpKeys, config: URLSessionConfiguration) {
        self.keys = keys
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 15
        config.waitsForConnectivity = false
        session = URLSession(configuration: config, delegate: FixedOrigin(), delegateQueue: nil)
    }

    // A troca do banco só começa quando os pedidos antigos terminaram ou foram cancelados.
    package func pause(_ value: Bool) async {
        paused = value
        if value {
            let running = Array(active.values)
            for request in running { request.cancel() }
            for request in running { _ = await request.value }
        }
    }

    package func handle(_ call: ClickUpCall) async throws -> ClickUpReply {
        guard !paused else { throw Rejection.locked }
        if call.action == "desconectar", let account = call.account {
            try keys.remove(account)
            return ClickUpReply("ok")
        }
        let key: String
        if let input = call.key {
            guard input.wholeMatch(of: /pk_[A-Za-z0-9_]{8,200}/) != nil else {
                return ClickUpReply("resposta", status: 401)
            }
            key = input
        } else {
            guard let id = call.account, let data = try? keys.read(id),
                  let saved = String(data: data, encoding: .utf8),
                  saved.wholeMatch(of: /pk_[A-Za-z0-9_]{8,200}/) != nil else { return ClickUpReply("sem_chave") }
            key = saved
        }
        guard !call.url.absoluteString.contains(key),
              call.url.absoluteString.removingPercentEncoding?.contains(key) == false,
              call.body?.contains(key) != true else { throw Rejection.invalid }
        var request = URLRequest(url: call.url)
        request.httpMethod = call.method
        request.setValue(key, forHTTPHeaderField: "Authorization")
        if let body = call.body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(body.utf8)
        }
        let id = UUID()
        let job = Task { [request, session] in await Self.send(request, session: session, key: key) }
        active[id] = job
        defer { active[id] = nil }
        let reply = await job.value
        guard !paused, !job.isCancelled else { throw Rejection.locked }
        if call.action == "conectar", reply.state == "resposta", reply.status == 200 {
            struct Identity: Decodable {
                struct User: Decodable {
                    let id: String
                    init(from decoder: Decoder) throws {
                        let fields = try decoder.container(keyedBy: CodingKeys.self)
                        if let number = try? fields.decode(Int.self, forKey: .id) { id = String(number) }
                        else { id = try fields.decode(String.self, forKey: .id) }
                    }
                    enum CodingKeys: CodingKey { case id }
                }
                let user: User
            }
            guard let identity = try? JSONDecoder().decode(Identity.self, from: Data(reply.body.utf8)),
                  ClickUpCall.validAccount(identity.user.id) else { return ClickUpReply("sem_resposta") }
            do { try keys.write(Data(key.utf8), for: identity.user.id) }
            catch { return ClickUpReply("sem_chave") }
        }
        return reply
    }

    private static func send(_ request: URLRequest, session: URLSession, key: String) async -> ClickUpReply {
        let limit = 8 * 1024 * 1024
        let deadline = ContinuousClock.now + .seconds(15)
        let uncertain = ClickUpReply("sem_resposta")
        do {
            try Task.checkCancellation()
            let (stream, response) = try await session.bytes(for: request)
            defer { stream.task.cancel() }
            guard let http = response as? HTTPURLResponse, http.url == request.url,
                  response.expectedContentLength <= limit else { return uncertain }
            var data = Data()
            for try await byte in stream {
                guard data.count < limit else { return uncertain }
                if data.count % 8192 == 0 && (Task.isCancelled || ContinuousClock.now >= deadline) { return uncertain }
                data.append(byte)
            }
            guard let body = String(data: data, encoding: .utf8), ContinuousClock.now < deadline else { return uncertain }
            // Mesmo se o servidor ecoar o cabeçalho em um erro, nem o texto nem os escapes
            // JSON dele podem chegar ao WebKit.
            let echo = body.contains(key) || (body.contains("\\u") && containsSecret(data, key))
            func header(_ name: String) -> String? {
                guard let text = http.value(forHTTPHeaderField: name), !text.contains(key) else { return nil }
                return text
            }
            return ClickUpReply("resposta", status: http.statusCode, body: echo ? "" : body,
                                retry: header("Retry-After"), reset: header("X-RateLimit-Reset"))
        } catch let error as URLError where [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost,
                                              .dnsLookupFailed, .dataNotAllowed].contains(error.code) {
            return ClickUpReply("sem_internet")
        } catch { return uncertain }
    }

    private static func containsSecret(_ data: Data, _ key: String) -> Bool {
        guard let json = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
              let canonical = try? JSONSerialization.data(withJSONObject: json, options: [.fragmentsAllowed]),
              let text = String(data: canonical, encoding: .utf8) else { return true }
        return text.contains(key)
    }
}
