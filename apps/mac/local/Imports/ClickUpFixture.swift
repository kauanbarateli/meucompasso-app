#if PROVA_LOCAL
import Foundation
import Security

// A máquina descartável não tem perfil de distribuição. Mede a permissão separadamente.
// Este segundo item só existe no Chaveiro local do executor de prova.
struct TrialKeys: ClickUpKeys {
    private let service: String
    init(service: String) {
        precondition(Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true)
        self.service = service + ".synthetic"
        SecKeychainSetUserInteractionAllowed(false)
        if CommandLine.arguments.dropFirst().first == "cuStart" {
            let probe = DeviceKeys(service: service + ".probe")
            var item = probe.query("101")
            item[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            item[kSecValueData] = Data("sample".utf8)
            let status = SecItemAdd(item as CFDictionary, nil)
            if status == errSecSuccess { try? probe.remove("101") }
            print("Proteção do aparelho \(status)")
            fflush(nil)
        }
    }
    private func query(_ account: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account]
    }
    func read(_ account: String) throws -> Data? {
        var fields = query(account)
        fields[kSecReturnData] = true
        var data: CFTypeRef?
        let status = SecItemCopyMatching(fields as CFDictionary, &data)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = data as? Data else { throw URLError(.unknown) }
        return bytes
    }
    func write(_ data: Data, for account: String) throws {
        var fields = query(account)
        let values: [CFString: Any] = [kSecValueData: data]
        var status = SecItemUpdate(fields as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            fields[kSecValueData] = data
            status = SecItemAdd(fields as CFDictionary, nil)
        }
        guard status == errSecSuccess, try read(account) == data else { throw URLError(.unknown) }
    }
    func remove(_ account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound,
              try read(account) == nil else { throw URLError(.unknown) }
    }
}

// Sem endereço de teste. O simulador recebe só método, caminho e corpo, pelo tubo do
// processo de prova. Nem o cabeçalho de autorização nem uma URL alternativa atravessam.
final class ClickUpFixture: URLProtocol, @unchecked Sendable {
    private static let lock = NSLock()
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard let url = request.url, url.scheme == "https", url.host == "api.clickup.com",
              let key = request.value(forHTTPHeaderField: "Authorization"),
              !url.absoluteString.contains(key), key.hasPrefix("pk_"),
              Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              let method = request.httpMethod else { return fail(.badURL) }
        if key.hasSuffix("_Offline") { return fail(.notConnectedToInternet) }
        if key.hasSuffix("_Invalid") { return reply(url, 401, Data(key.utf8), nil) }
        guard key == "pk_" + "Fixture_Origin_101" else { return fail(.badURL) }
        var bytes = request.httpBody ?? Data()
        if bytes.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 4096)
            while true {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                bytes.append(contentsOf: buffer.prefix(n))
            }
        }
        guard let body = String(data: bytes, encoding: .utf8), !body.contains(key),
              let packet = try? JSONEncoder().encode([method, url.absoluteString, body]) else { return fail(.badURL) }
        let line: String? = Self.lock.withLock {
            FileHandle.standardOutput.write(Data(("fixture " + packet.base64EncodedString() + "\n").utf8))
            return readLine()
        }
        guard let line, let data = Data(base64Encoded: line),
              let parts = try? JSONDecoder().decode([String].self, from: data),
              parts.count == 3, let code = Int(parts[0]) else { return fail(.networkConnectionLost) }
        reply(url, code, Data(parts[1].utf8), parts[2].isEmpty ? nil : parts[2])
    }

    private func reply(_ url: URL, _ status: Int, _ data: Data, _ retry: String?) {
        let headers = retry.map { ["Retry-After": $0] }
        guard let http = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1",
                                         headerFields: headers) else { return fail(.badURL) }
        client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    private func fail(_ code: URLError.Code) {
        client?.urlProtocol(self, didFailWithError: URLError(code))
    }
}
#endif
