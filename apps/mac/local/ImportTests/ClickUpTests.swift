import Foundation
import CryptoKit
import Security
import XCTest
@testable import LocalImports

private final class Keys: ClickUpKeys, @unchecked Sendable {
    private let lock = NSLock()
    private var bytes: Data?
    let deny: Bool
    init(deny: Bool = false) { self.deny = deny }
    func read(_ account: String) throws -> Data? {
        guard !deny else { throw URLError(.unknown) }
        return lock.withLock { account == "42" ? bytes : nil }
    }
    func write(_ data: Data, for account: String) throws {
        guard account == "42", !deny else { throw URLError(.unknown) }
        lock.withLock { bytes = data }
    }
    func remove(_ account: String) throws {
        guard !deny else { throw URLError(.unknown) }
        lock.withLock { bytes = nil }
    }
}

private final class Remote: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard let url = request.url, url.host == "api.clickup.com", url.scheme == "https",
              let key = request.value(forHTTPHeaderField: "Authorization"), key.hasPrefix("pk_"),
              !url.absoluteString.contains(key), request.value(forHTTPHeaderField: "Cookie") == nil else {
            XCTFail("Destino ou credencial incorreta")
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        if let code = Int(url.lastPathComponent) {
            client?.urlProtocol(self, didFailWithError: NSError(domain: NSURLErrorDomain, code: code))
            return
        }
        var status = 200
        var data = Data(#"{"user":{"id":42}}"#.utf8)
        var headers = ["Set-Cookie": "test=one", "Retry-After": "10", "X-RateLimit-Reset": "123"]
        if key.hasSuffix("bad") { status = 401 }
        switch url.lastPathComponent {
        case "redirect":
            headers["Location"] = "https://outside.invalid/"
            status = 307
        case "echo":
            headers["Retry-After"] = key
            data = Data(("\"" + key.replacingOccurrences(of: "_", with: "\\u005f") + "\"").utf8)
        case "oversize": data = Data(repeating: 48, count: 8 * 1024 * 1024 + 1)
        case "write":
            XCTAssertTrue(request.httpMethod == "POST" || request.httpMethod == "PUT")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        default: XCTAssertEqual(request.httpMethod, "GET")
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class ClickUpTests: XCTestCase {
    private let secret = "pk_" + String(repeating: "a", count: 17)
    private func fixture(_ keys: Keys = Keys()) -> ClickUpBridge {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [Remote.self]
        return ClickUpBridge(keys: keys, config: config)
    }
    private func connect(_ value: String) throws -> ClickUpCall {
        try ClickUpCall(["action": "conectar", "chave": value])
    }
    private func request(_ path: String, _ method: String = "GET") throws -> ClickUpCall {
        let body: Any = method == "GET" ? NSNull() as Any : "{}" as Any
        return try ClickUpCall(["action": "pedir", "conta": "42",
            "pedido": ["metodo": method, "caminho": path, "corpo": body] as [String: Any]])
    }

    func testLocalKeychainBinding() throws {
        struct TestDevice: DeviceBinding {
            let key = P256.KeyAgreement.PrivateKey()
            func agree(with peer: P256.KeyAgreement.PublicKey, restoring: Data?) throws -> (Data, SharedSecret) {
                (Data(), try key.sharedSecretFromKeyAgreement(with: peer))
            }
        }
        let first = TestDevice()
        let local = BoundClickUpKeys(service: "test", binding: first)
        let other = BoundClickUpKeys(service: "test", binding: TestDevice())
        let bytes = Data(secret.utf8)
        let sealed = try local.wrap(bytes, for: "42")
        XCTAssertNil(sealed.range(of: bytes))
        XCTAssertTrue(try local.unwrap(sealed, for: "42") == bytes)
        XCTAssertThrowsError(try other.unwrap(sealed, for: "42"))
        XCTAssertThrowsError(try local.unwrap(sealed, for: "43"))
        XCTAssertThrowsError(try BoundClickUpKeys(service: "other", binding: first).unwrap(sealed, for: "42"))
        XCTAssertTrue(local.query("42")[kSecAttrSynchronizable] as? Bool == false)
        XCTAssertTrue(local.query("42")[kSecUseDataProtectionKeychain] as? Bool == false)
    }

    func testFixedOrigin() throws {
        let query = DeviceKeys(service: "trial").query("42")
        XCTAssertTrue(query[kSecUseDataProtectionKeychain] as? Bool == true)
        XCTAssertTrue(query[kSecAttrSynchronizable] as? Bool == false)
        for path in ["//outside.invalid", "https://other.invalid/", "/api/v2/../user", "/api/v2/%2e%2e/user",
                     "/api/v2/https://other.invalid", "/api/v2/a#part", "/api/v3/user", "/api/v2/a%0d%0a"] {
            XCTAssertThrowsError(try request(path))
        }
        XCTAssertThrowsError(try request("/api/v2/user", "DELETE"))
        XCTAssertFalse(String(reflecting: try connect(secret)).contains(secret))
    }

    func testAccountAndDisconnection() async throws {
        let keys = Keys()
        let bridge = fixture(keys)
        for value in ["invalid", secret + "bad"] {
            let failed = try await bridge.handle(connect(value))
            XCTAssertEqual(failed.status, 401)
            XCTAssertNil(try keys.read("42"))
        }
        _ = try await bridge.handle(connect(secret))
        XCTAssertTrue(try keys.read("42") == Data(secret.utf8))
        _ = try await bridge.handle(connect(secret + "x"))
        XCTAssertTrue(try keys.read("42") == Data((secret + "x").utf8))
        for verb in ["PUT", "POST"] {
            let sent = try await bridge.handle(request("/api/v2/write", verb))
            XCTAssertEqual(sent.status, 200)
        }
        for _ in 0..<2 { _ = try await bridge.handle(ClickUpCall(["action": "desconectar", "conta": "42"])) }
        let missing = try await bridge.handle(request("/api/v2/user"))
        XCTAssertEqual(missing.state, "sem_chave")
        let locked = fixture(Keys(deny: true))
        let refused = try await locked.handle(connect(secret))
        XCTAssertEqual(refused.state, "sem_chave")
        do {
            _ = try await locked.handle(ClickUpCall(["action": "desconectar", "conta": "42"]))
            XCTFail("Não confirmou a remoção")
        } catch {}
    }

    func testResponseAndPause() async throws {
        let bridge = fixture()
        _ = try await bridge.handle(connect(secret))
        let redirect = try await bridge.handle(request("/api/v2/redirect"))
        XCTAssertEqual(redirect.status, 307)
        XCTAssertEqual(redirect.retry, "10")
        XCTAssertEqual(redirect.reset, "123")
        let echo = try await bridge.handle(request("/api/v2/echo"))
        XCTAssertEqual(echo.body, "")
        XCTAssertNil(echo.retry)
        let large = try await bridge.handle(request("/api/v2/oversize"))
        XCTAssertEqual(large.state, "sem_resposta")
        await bridge.pause(true)
        do {
            _ = try await bridge.handle(request("/api/v2/write", "PUT"))
            XCTFail("Pedido durante restauração")
        } catch {}
    }

    func testClassifiesUncertainty() async throws {
        let bridge = fixture()
        _ = try await bridge.handle(connect(secret))
        for code: URLError.Code in [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost,
                                    .dnsLookupFailed, .dataNotAllowed, .networkConnectionLost, .timedOut, .cancelled] {
            let answer = try await bridge.handle(request("/api/v2/\(code.rawValue)"))
            let unknown: [URLError.Code] = [.networkConnectionLost, .timedOut, .cancelled]
            XCTAssertEqual(answer.state, unknown.contains(code) ? "sem_resposta" : "sem_internet")
        }
    }
}
