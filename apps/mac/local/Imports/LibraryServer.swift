#if PROVA_LOCAL
import Foundation

// Toda requisição da montagem de prova termina aqui, inclusive as inesperadas.
private let queryTitle = "Mar aberto"
final class LibraryServer: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              CommandLine.arguments.dropFirst().first == "backupUILibraryCreate",
              request.httpMethod == "GET", request.httpBody == nil else { return fail() }
        if url.host == "openlibrary.org", url.path == "/search.json" {
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            guard Set(items.map(\.name)) == ["title", "limit", "fields"],
                  items.first(where: { $0.name == "title" })?.value == queryTitle else { return fail() }
            send(url, Data(#"{"docs":[{"title":"Mar aberto","cover_i":731}]}"#.utf8), "application/json")
        } else if url.absoluteString == "https://covers.openlibrary.org/b/id/731-M.jpg?default=false",
                  let file = Bundle.main.url(forResource: "catalogo", withExtension: "jpg"),
                  let image = try? Data(contentsOf: file) {
            send(url, image, "image/jpeg")
        } else { fail() }
    }

    private func fail() {
        client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
    }

    private func send(_ url: URL, _ data: Data, _ type: String) {
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": type]) else { return fail() }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
}
#endif
