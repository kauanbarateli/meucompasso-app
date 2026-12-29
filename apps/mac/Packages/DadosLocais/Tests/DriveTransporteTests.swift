import CryptoKit
import Foundation
import XCTest

@testable import DadosLocais

final class DriveTransporteTests: XCTestCase {
    private let endereco = "https://storage.exemplo.invalid/privado/documento?assinatura=sintetica"

    func testSimuladorRecebePUTCondicionalEAceita412() async throws {
        let arquivo = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try ArmazenamentoSintetico.pdf.write(to: arquivo)
        defer { try? FileManager.default.removeItem(at: arquivo) }
        let transporte = try self.transporte()
        try await transporte.enviar(
            .init(id: "objeto", version_id: "versao", upload_url: endereco,
                upload_headers: ["content-length": String(ArmazenamentoSintetico.pdf.count), "if-none-match": "*"]),
            arquivo: arquivo, tamanho: ArmazenamentoSintetico.pdf.count, progresso: { _ in })
    }

    func testBaixaEmDiscoERecusaTamanhoResumoAssinaturaEOuRedirecionamento() async throws {
        let bytes = ArmazenamentoSintetico.pdf
        let resumo = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        let transporte = try self.transporte()
        let diretorio = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: diretorio, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: diretorio) }
        let bom = diretorio.appendingPathComponent("bom")
        try await transporte.baixar(.init(id: "objeto", version_id: "versao", url: endereco,
            type: .pdf, size: bytes.count, sha256: resumo, name: "prova.pdf"), para: bom)
        XCTAssertEqual(try Data(contentsOf: bom), bytes)

        let recusadas: [DriveTransporte.Leitura] = [
            .init(id: "objeto", version_id: "versao", url: endereco, type: .pdf, size: bytes.count - 1,
                sha256: resumo, name: "prova.pdf"),
            .init(id: "objeto", version_id: "versao", url: endereco, type: .pdf, size: bytes.count,
                sha256: String(repeating: "0", count: 64), name: "prova.pdf"),
            .init(id: "objeto", version_id: "versao", url: endereco, type: .png, size: bytes.count,
                sha256: resumo, name: "prova.png"),
            .init(id: "objeto", version_id: "versao", url: endereco + "&redirect=1", type: .pdf, size: bytes.count,
                sha256: resumo, name: "prova.pdf"),
        ]
        for (indice, leitura) in recusadas.enumerated() {
            do {
                try await transporte.baixar(leitura, para: diretorio.appendingPathComponent("recusa-\(indice)"))
                XCTFail("A leitura \(indice) deveria ser recusada.")
            } catch let falha as FalhaDoDrive {
                XCTAssertEqual(falha.codigo, FalhaDoDrive.integridade.codigo)
            }
        }
    }

    func testBaixaArquivoComumConferindoResumoEAssinatura() async throws {
        let transporte = try self.transporte()
        let diretorio = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: diretorio, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: diretorio) }
        for (tipo, bytes, nome, url) in [
            (TipoDoDrive.zip, ArmazenamentoSintetico.zip, "teste.docx", endereco + "&zip=1"),
            (TipoDoDrive.binario, ArmazenamentoSintetico.pdf, "teste.bin", endereco),
        ] {
            let resumo = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
            let destino = diretorio.appendingPathComponent(nome)
            try await transporte.baixar(.init(id: "objeto", version_id: "versao", url: url,
                type: tipo, size: bytes.count, sha256: resumo, name: nome), para: destino)
            XCTAssertEqual(try Data(contentsOf: destino), bytes)
        }
    }

    private func transporte() throws -> DriveTransporte {
        let destino = try XCTUnwrap(DestinoDoDrive(origem: "https://storage.exemplo.invalid", bucket: "privado"))
        return DriveTransporte(destino: destino) {
            let configuracao = URLSessionConfiguration.ephemeral
            configuracao.protocolClasses = [ArmazenamentoSintetico.self]
            return configuracao
        }
    }
}

private final class ArmazenamentoSintetico: URLProtocol {
    static let pdf = Data("%PDF-1.7\nSintético\n".utf8)
    static let zip = Data([0x50, 0x4b, 0x03, 0x04, 0x01])

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let dados: Data
        let status: Int
        var cabecalhos: [String: String] = [:]
        if request.value(forHTTPHeaderField: "Authorization") != nil ||
            request.value(forHTTPHeaderField: "Cookie") != nil
        {
            (dados, status) = (Data(), 400)
        } else if request.httpMethod == "PUT" {
            let condicao = request.value(forHTTPHeaderField: "If-None-Match") == "*"
            (dados, status) = (Data(), condicao ? 412 : 400)
        } else if url.query?.contains("redirect=1") == true {
            (dados, status) = (Data(), 302)
            cabecalhos["Location"] = "https://terceiro.exemplo.invalid/sintetico"
        } else {
            (dados, status) = (url.query?.contains("zip=1") == true ? Self.zip : Self.pdf, 200)
        }
        cabecalhos["Content-Length"] = String(dados.count)
        let resposta = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: cabecalhos)!
        client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: dados)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
