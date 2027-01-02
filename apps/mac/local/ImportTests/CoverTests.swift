import CoreGraphics
import DadosLocais
import Foundation
import ImageIO
@testable import LocalImports
import XCTest

private final class CatalogFixture: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return XCTFail("Sem destino") }
        XCTAssertEqual(url.scheme, "https")
        XCTAssertNil(url.port)
        XCTAssertNil(url.user)
        XCTAssertNil(url.fragment)
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertNil(request.httpBody)
        XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertNil(request.value(forHTTPHeaderField: "Referer"))
        XCTAssertTrue(request.value(forHTTPHeaderField: "User-Agent")?.hasSuffix("/1.0") == true)
        XCTAssertLessThanOrEqual(request.timeoutInterval, 4)
        if url.host == "openlibrary.org" {
            XCTAssertEqual(url.path, "/search.json")
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            XCTAssertTrue(Set(items.map(\.name)).isSubset(of: ["title", "author", "isbn", "limit", "fields"]))
            let title = items.first { $0.name == "title" }?.value
            switch title {
            case "offline": client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            case "slow": client?.urlProtocol(self, didFailWithError: URLError(.timedOut))
            case "large": send(Data(repeating: 65, count: 128_001), type: "application/json")
            case "delayed":
                Thread.sleep(forTimeInterval: 0.25)
                send(Data(#"{"docs":[]}"#.utf8), type: "application/json")
            case "empty": send(Data(#"{"docs":[]}"#.utf8), type: "application/json")
            default:
                let number = ["oversize": 2, "binary": 3, "html": 4, "redirect": 5][title ?? ""] ?? 1
                send(Data("{\"docs\":[{\"title\":\"Livro\",\"cover_i\":\(number)}]}".utf8), type: "application/json")
            }
        } else {
            guard url.host == "covers.openlibrary.org", url.query == "default=false" else {
                XCTFail("Destino fora da lista")
                client?.urlProtocol(self, didFailWithError: URLError(.badURL))
                return
            }
            switch url.path {
            case "/b/id/1-M.jpg":
                let context = CGContext(data: nil, width: 60, height: 90, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
                context.fill(CGRect(x: 0, y: 0, width: 60, height: 90))
                let data = NSMutableData()
                let dest = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil)!
                CGImageDestinationAddImage(dest, context.makeImage()!, nil)
                XCTAssertTrue(CGImageDestinationFinalize(dest))
                send(data as Data, type: "image/jpeg")
            case "/b/id/2-M.jpg":
                send(Data([1]), type: "image/jpeg", extra: ["Content-Length": "1000001"])
            case "/b/id/3-M.jpg": send(Data("not an image".utf8), type: "image/jpeg")
            case "/b/id/4-M.jpg": send(Data("<html>".utf8), type: "text/html")
            case "/b/id/5-M.jpg":
                send(Data(), type: "image/jpeg", status: 302, extra: ["Location": "https://outside.invalid/"])
            default: XCTFail("Rota indevida")
            }
        }
    }

    func send(_ data: Data, type: String, status: Int = 200, extra: [String: String] = [:]) {
        var headers = extra
        headers["Content-Type"] = type
        let result = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!
        client?.urlProtocol(self, didReceive: result, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class CoverTests: XCTestCase {
    private func fixture() -> CoverCatalog {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [CatalogFixture.self]
        return CoverCatalog(configuration: config, interval: .zero)
    }

    func testOnlyBookFieldsAndFixedParameters() throws {
        for bad in [["author": "A"], ["isbn": "123"], ["title": "T", "url": "x"],
                    ["title": "T", "note": "private"], ["title": String(repeating: "A", count: 201)]] {
            XCTAssertThrowsError(try BookQuery(bad))
        }
        let input = ["title": "A+B &lang=xx", "author": "Inventado", "isbn": "0000000000"]
        let url = try BookQuery(input).url
        let items = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        XCTAssertEqual(items.count, 5)
        XCTAssertEqual(items.last?.value, "8")
        XCTAssertEqual(items[3].value, "title,author_name,first_publish_year,cover_i")
        for (name, value) in input { XCTAssertEqual(items.first { $0.name == name }?.value, value) }
        XCTAssertFalse(url.absoluteString.contains("+"))
    }

    func testRedirectMayOnlyDropDefaultParameter() throws {
        let url = try XCTUnwrap(URL(string: "https://covers.openlibrary.org/b/id/1-M.jpg?default=false"))
        XCTAssertEqual(CoverCatalog.redirect(url.path, from: url)?.absoluteString,
                       "https://covers.openlibrary.org/b/id/1-M.jpg")
        for bad in ["https://outside.invalid", "//covers.openlibrary.org.evil.invalid/b/id/1-M.jpg",
                    "http://covers.openlibrary.org/b/id/1-M.jpg", "/b/id/2-M.jpg", "/b/id/1-M.jpg?x",
                    "https://other@covers.openlibrary.org/b/id/1-M.jpg", "/search.json"] {
            XCTAssertNil(CoverCatalog.redirect(bad, from: url))
        }
    }

    func testSearchMakesOnlyLocalPreviews() async throws {
        let catalog = fixture()
        let before = await catalog.preview(1)
        XCTAssertNil(before)
        let result = try await catalog.search(BookQuery(["title": "Livro"]))
        let rows = try XCTUnwrap(JSONSerialization.jsonObject(with: result) as? [[String: Any]])
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows.first?["cover_id"] as? Int, 1)
        let preview = await catalog.preview(1)
        XCTAssertTrue(try XCTUnwrap(preview).count <= 128_000)
        let empty = try await catalog.search(BookQuery(["title": "empty"]))
        XCTAssertEqual(empty, Data("[]".utf8))
    }

    func testSlowResponseWithinTimeLimitIsAccepted() async throws {
        let catalog = fixture()
        let result = try await catalog.search(BookQuery(["title": "delayed"]))
        XCTAssertEqual(result, Data("[]".utf8))
    }

    func testUnavailableOnNetworkTimeoutBadTypeOversizeOrRedirect() async {
        let catalog = fixture()
        for mode in ["offline", "slow", "large", "binary", "html", "oversize", "redirect"] {
            do {
                _ = try await catalog.search(BookQuery(["title": mode]))
                XCTFail(mode)
            } catch {}
        }
    }
}
