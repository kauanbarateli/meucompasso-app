import DadosLocais
import Foundation
import ShellKit

private enum CatalogIssue: Error { case invalid, unavailable }

package struct BookQuery: Sendable, Equatable {
    let url: URL

    package init(_ fields: [String: Any]) throws {
        guard Set(fields.keys).isSubset(of: ["title", "author", "isbn"]),
              fields["title"] != nil || fields["isbn"] != nil else { throw CatalogIssue.invalid }
        var query = [URLQueryItem]()
        for key in ["title", "author", "isbn"] where fields[key] != nil {
            guard let raw = fields[key] as? String, raw.count <= 200, raw.utf8.count <= 800,
                  raw.rangeOfCharacter(from: .controlCharacters) == nil else { throw CatalogIssue.invalid }
            let value = raw.trimmingCharacters(in: .whitespaces)
            guard !value.isEmpty else { throw CatalogIssue.invalid }
            if key == "isbn", value.wholeMatch(of: /(?:[0-9]{9}[0-9Xx]|[0-9]{13})/) == nil {
                throw CatalogIssue.invalid
            }
            query.append(URLQueryItem(name: key, value: value))
        }
        var parts = URLComponents()
        parts.scheme = "https"
        parts.host = "openlibrary.org"
        parts.path = "/search.json"
        parts.queryItems = query + [
            URLQueryItem(name: "fields", value: "title,author_name,first_publish_year,cover_i"),
            URLQueryItem(name: "limit", value: "8"),
        ]
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = parts.url else { throw CatalogIssue.invalid }
        self.url = url
    }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

package actor CoverCatalog {
    private let session: URLSession
    private let agent: String
    private let interval: Duration
    private var next = ContinuousClock.now
    private var previews = [Int: Data]()
    private var last: (query: BookQuery, result: Data, expires: ContinuousClock.Instant)?
    private var searching = false

    package init() {
        let configuration = URLSessionConfiguration.ephemeral
        #if PROVA_LOCAL
        configuration.protocolClasses = [LibraryServer.self]
        #endif
        self.init(configuration: configuration, interval: .seconds(1))
    }

    init(configuration: URLSessionConfiguration, interval: Duration) {
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 4
        configuration.timeoutIntervalForResource = 6
        configuration.waitsForConnectivity = false
        session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
        agent = (Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "LocalLibrary") + "/1.0"
        self.interval = interval
    }

    package func preview(_ number: Int) -> Data? { previews[number] }

    private struct Matches: Decodable {
        struct Book: Decodable {
            let title: String?
            let cover_i: Int?
            let author_name: [String]?
            let first_publish_year: Int?
        }
        let docs: [Book]
    }

    // Sem consulta ao abrir a estante. Pré-carrega até três capas só na ação de busca.
    package func search(_ query: BookQuery) async throws -> Data {
        guard !searching else { throw CatalogIssue.unavailable }
        if let last, last.query == query, last.expires > .now { return last.result }
        searching = true
        defer { searching = false }
        let deadline = ContinuousClock.now + .seconds(16)
        let json = try await read(query.url, image: false, deadline: deadline)
        let books = try JSONDecoder().decode(Matches.self, from: json).docs
        var options = [[String: Any]]()
        var images = [Int: Data]()
        var attempted = Set<Int>()
        for book in books.prefix(8) {
            guard let number = book.cover_i, RotaDaCapa.numeros.contains(number),
                  let title = book.title, !title.isEmpty, attempted.insert(number).inserted,
                  let url = URL(string: "https://covers.openlibrary.org/b/id/\(number)-M.jpg?default=false")
            else { continue }
            do {
                if let cached = previews[number] {
                    images[number] = cached
                } else {
                    let bytes = try await read(url, image: true, deadline: deadline)
                    images[number] = try LocalDatabase.catalogThumbnail(bytes)
                }
                let author = book.author_name?.first.map { String($0.prefix(200)) }
                options.append(["cover_id": number, "title": String(title.prefix(200)),
                                "author": author as Any? ?? NSNull(),
                                "year": book.first_publish_year as Any? ?? NSNull()])
            } catch {
                try Task.checkCancellation()
            }
            if attempted.count == 3 || ContinuousClock.now >= deadline { break }
        }
        guard !images.isEmpty || attempted.isEmpty else { throw CatalogIssue.unavailable }
        let result = try JSONSerialization.data(withJSONObject: options)
        previews = images
        last = (query, result, .now + .seconds(300))
        return result
    }

    // A única troca de endereço aceita é a imagem exata, sem o parâmetro de ausência.
    static func redirect(_ location: String, from url: URL) -> URL? {
        guard url.host == "covers.openlibrary.org", url.scheme == "https",
              url.port == nil, url.user == nil, url.password == nil, url.fragment == nil,
              url.path.wholeMatch(of: /\/b\/id\/[1-9][0-9]{0,9}-M\.jpg/) != nil,
              url.query == "default=false",
              let target = URL(string: location, relativeTo: url)?.absoluteURL,
              target.absoluteString == "https://covers.openlibrary.org" + url.path else { return nil }
        return target
    }

    private func read(_ url: URL, image: Bool, deadline: ContinuousClock.Instant) async throws -> Data {
        guard next < deadline else { throw CatalogIssue.unavailable }
        try await Task.sleep(until: next, clock: .continuous)
        try Task.checkCancellation()
        let remaining = ContinuousClock.now.duration(to: deadline)
        guard remaining > .zero else { throw CatalogIssue.unavailable }
        next = .now + interval
        var request = URLRequest(url: url)
        request.timeoutInterval = min(4, Double(remaining.components.seconds) + 0.1)
        request.setValue(agent, forHTTPHeaderField: "User-Agent")
        request.setValue(image ? "image/jpeg, image/png" : "application/json", forHTTPHeaderField: "Accept")
        let (stream, response) = try await session.bytes(for: request)
        defer { stream.task.cancel() }
        guard let http = response as? HTTPURLResponse, http.url == url else { throw CatalogIssue.invalid }
        if [301, 302, 303, 307, 308].contains(http.statusCode),
           let location = http.value(forHTTPHeaderField: "Location"),
           let target = Self.redirect(location, from: url) {
            stream.task.cancel()
            return try await read(target, image: true, deadline: deadline)
        }
        let limit = image ? 1_000_000 : 128_000
        guard http.statusCode == 200, response.expectedContentLength <= limit,
              let mime = http.mimeType, image ? ["image/jpeg", "image/png"].contains(mime) : mime == "application/json"
        else { throw CatalogIssue.invalid }
        var bytes = Data()
        for try await byte in stream {
            guard bytes.count < limit, ContinuousClock.now < deadline else { throw CatalogIssue.invalid }
            bytes.append(byte)
        }
        guard !bytes.isEmpty, !image || tipoDaMiniatura(bytes) == mime else { throw CatalogIssue.invalid }
        return bytes
    }
}
