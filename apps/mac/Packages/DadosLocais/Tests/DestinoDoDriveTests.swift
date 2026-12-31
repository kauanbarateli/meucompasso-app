import Foundation
import XCTest

@testable import DadosLocais

final class DestinoDoDriveTests: XCTestCase {
    private let origem = "https://objetos.exemplo.invalid"
    private let caminho = "/privado/Versao_1-x?X-Amz-Signature=aa&valor=a%2Bb"
    private let cabecalhos = ["content-length": "12", "if-none-match": "*"]

    func testPreservaURLAssinadaEUsaSoCabecalhosDoMetodo() throws {
        let destino = try XCTUnwrap(DestinoDoDrive(origem: origem, bucket: "privado"))
        let get = try destino.pedido(origem + caminho, para: .ler, cabecalhos: [:])
        XCTAssertEqual(get.url?.absoluteString, origem + caminho)
        XCTAssertEqual(get.httpMethod, "GET")
        XCTAssertTrue(get.allHTTPHeaderFields?.isEmpty ?? true)

        let put = try destino.pedido(origem + caminho, para: .enviar(tamanho: 12), cabecalhos: cabecalhos)
        XCTAssertEqual(put.url?.absoluteString, origem + caminho)
        XCTAssertEqual(put.httpMethod, "PUT")
        XCTAssertEqual(put.value(forHTTPHeaderField: "Content-Length"), "12")
        XCTAssertEqual(put.value(forHTTPHeaderField: "If-None-Match"), "*")
    }

    func testRecusaOrigemBucketEChavesForaDoFormato() throws {
        let destino = try XCTUnwrap(DestinoDoDrive(origem: origem, bucket: "privado"))
        for url in [
            "http://objetos.exemplo.invalid" + caminho,
            "https://objetos.exemplo.invalid.evil.invalid" + caminho,
            "https://objetos.exemplo.invalid:444" + caminho,
            "https://pessoa@objetos.exemplo.invalid" + caminho,
            origem + caminho + "#trecho",
            origem + "/vizinho/chave?x=1",
            origem + "/privado/chave/extra?x=1",
            origem + "/privado/%2e%2e?x=1",
            origem + "/privado/chave%2Fextra?x=1",
            origem + "/privado/chave",
        ] {
            XCTAssertThrowsError(try destino.pedido(url, para: .ler, cabecalhos: [:])) {
                XCTAssertEqual($0 as? DestinoDoDrive.Recusa, .endereco)
            }
        }
    }

    func testRecusaCabecalhosExtrasValoresDiferentesEAusencias() throws {
        let destino = try XCTUnwrap(DestinoDoDrive(origem: origem, bucket: "privado"))
        for headers in [
            [:], ["content-length": "12"], ["content-length": "13", "if-none-match": "*"],
            ["content-length": "12", "if-none-match": "outro"],
            cabecalhos.merging(["authorization": "sintetica"]) { anterior, _ in anterior },
            cabecalhos.merging(["Content-Length": "12"]) { anterior, _ in anterior },
        ] {
            XCTAssertThrowsError(try destino.pedido(origem + caminho, para: .enviar(tamanho: 12), cabecalhos: headers)) {
                XCTAssertEqual($0 as? DestinoDoDrive.Recusa, .cabecalhos)
            }
        }
        XCTAssertThrowsError(try destino.pedido(origem + caminho, para: .ler, cabecalhos: cabecalhos))
    }

    func testHTTPSoNoEnsaioEEmLoopback() throws {
        let local = "http://127.0.0.1:3201"
        #if ENSAIO
            let destino = try XCTUnwrap(DestinoDoDrive(origem: local, bucket: "privado"))
            XCTAssertNoThrow(try destino.pedido(local + caminho, para: .ler, cabecalhos: [:]))
            let local443 = try XCTUnwrap(DestinoDoDrive(origem: "http://127.0.0.1:443", bucket: "privado"))
            XCTAssertThrowsError(try local443.pedido("http://127.0.0.1" + caminho, para: .ler, cabecalhos: [:]))
        #else
            XCTAssertNil(DestinoDoDrive(origem: local, bucket: "privado"))
        #endif
        XCTAssertNil(DestinoDoDrive(origem: "http://objetos.exemplo.invalid", bucket: "privado"))
        XCTAssertNil(DestinoDoDrive(origem: origem + "/fora", bucket: "privado"))
        XCTAssertNil(DestinoDoDrive(origem: origem, bucket: "../outro"))
    }
}
