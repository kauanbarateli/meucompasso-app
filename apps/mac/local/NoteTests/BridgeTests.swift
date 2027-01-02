import Foundation
import XCTest
import ShellKit
@testable import NoteFiles

final class BridgeTests: XCTestCase {
    func testLocalExampleMatchesClientAndIsRejectedByConnectedApp() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../../contracts/ponte-mac/v1/notas.exemplos.json").standardizedFileURL
        let input = try JSONSerialization.jsonObject(with: Data(contentsOf: url))
        let body = try XCTUnwrap(input as? [String: Any])
        guard case .write(let path, let bytes, nil) = try NoteRequest(body) else {
            return XCTFail("Esperava criação")
        }
        XCTAssertEqual(path, "Oficina/Janela.md")
        XCTAssertEqual(bytes, Data("# Janela".utf8))
        if case .success = Ponte.ler(body) { XCTFail("A janela conectada aceitou uma gravação de nota") }
    }

    func testOnlyKnownFieldsAndShapes() throws {
        let base = ["contract": Ponte.contrato, "type": "notas"]
        func decode(_ action: String, _ fields: [String: Any]) throws -> NoteRequest {
            var body = fields
            body["action"] = action
            for (name, value) in base { body[name] = value }
            return try NoteRequest(body)
        }
        for name in ["escolher", "mostrar", "situacao"] {
            XCTAssertNoThrow(try decode(name, [:]))
            XCTAssertThrowsError(try decode(name, ["caminho": "A.md"]))
        }
        XCTAssertThrowsError(try decode("gravar", ["caminho": "A.md", "conteudo": "YQ=="]))
        XCTAssertThrowsError(try decode("apagar", ["caminho": ".excluidas/A.md", "soma": NSNull()]))
        XCTAssertThrowsError(try decode("ler", ["caminho": "A.md", "inicio": false, "soma": NSNull()]))
        XCTAssertThrowsError(try decode("ler", ["caminho": "A.md", "inicio": 12, "soma": NSNull()]))
        XCTAssertNoThrow(try decode("ler", ["caminho": "A.md", "inicio": 0, "soma": NSNull()]))
        XCTAssertThrowsError(try decode("listar", ["cursor": "texto"]))
        for (name, fields) in [
            ("pastas", ["cursor": NSNull()] as [String: Any]),
            ("criarPasta", ["nome": "Nova"]),
            ("renomearPasta", ["nome": "Nova", "novo": "Outra"]),
            ("removerPasta", ["nome": "Outra"]),
            ("abrirFora", ["caminho": "Sol.md"])
        ] {
            XCTAssertNoThrow(try decode(name, fields))
            XCTAssertThrowsError(try decode(name, [:]))
            XCTAssertThrowsError(try decode(name, fields.merging(["extra": ""]) { $1 }))
        }
        XCTAssertThrowsError(try decode("pastas", ["cursor": true]))
        XCTAssertThrowsError(try decode("renomearPasta", ["nome": "Nova", "novo": 1]))
        XCTAssertThrowsError(try decode("motorGravar", [:]))
        XCTAssertThrowsError(try NoteRequest(["type": "notas", "action": "situacao"]))
        let local = base.merging(["action": "situacao"]) { $1 }
        if case .success = Ponte.ler(local) { XCTFail("O app conectado não atende o pedido local") }
    }

    func testPagesAndInvalidationAfterExternalChanges() async throws {
        let fm = FileManager.default
        let url = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: url, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: url) }
        let folder = try NoteFolder(url)
        let operations = NoteOperations()
        let first = await operations.changed(folder)
        XCTAssertFalse(first)
        for i in 0...100 {
            try Data("Nota de teste".utf8).write(to: url.appendingPathComponent("\(i).md"))
        }
        let added = await operations.changed(folder)
        let stable = await operations.changed(folder)
        XCTAssertTrue(added)
        XCTAssertFalse(stable)
        func page(_ cursor: String?) async throws -> [String: Any] {
            let reply = try await operations.run(.list(cursor), in: folder)
            return try XCTUnwrap(Ponte.resposta(reply)["data"] as? [String: Any])
        }
        let one = try await page(nil)
        let cursor = try XCTUnwrap(one["proxima"] as? String)
        for i in 0...100 { try folder.createFolder("Vazia \(i)") }
        let foldersChanged = await operations.changed(folder)
        XCTAssertTrue(foldersChanged)
        let reply = try await operations.run(.folders(nil), in: folder)
        let data = try XCTUnwrap(Ponte.resposta(reply)["data"] as? [String: Any])
        let next = try XCTUnwrap(data["proxima"] as? String)
        let names = try XCTUnwrap(data["pastas"] as? [String])
        XCTAssertEqual(names.count, 100)
        let two = try await page(cursor)
        let rest = try await operations.run(.folders(next), in: folder)
        let tail = try XCTUnwrap(Ponte.resposta(rest)["data"] as? [String: Any])
        XCTAssertTrue(tail["proxima"] is NSNull)
        let lastNames = try XCTUnwrap(tail["pastas"] as? [String])
        XCTAssertEqual(names + lastNames, (0...100).map { "Vazia \($0)" }.sorted())
        let firstRows = try XCTUnwrap(one["arquivos"] as? [[String: Any]])
        let lastRows = try XCTUnwrap(two["arquivos"] as? [[String: Any]])
        XCTAssertTrue((firstRows + lastRows).allSatisfy { $0["modificado"] as? Int != nil })
        XCTAssertEqual(firstRows.count, 100)
        XCTAssertEqual(lastRows.count, 1)
        XCTAssertEqual(Set((firstRows + lastRows).compactMap { $0["caminho"] as? String }).count, 101)
        XCTAssertTrue(two["proxima"] is NSNull)
        do { _ = try await page(cursor); XCTFail("Cursor já consumido") }
        catch NoteError.changed {}
        try Data("Outro editor".utf8).write(to: url.appendingPathComponent("0.md"))
        let modified = await operations.changed(folder)
        XCTAssertTrue(modified)
        try fm.removeItem(at: url.appendingPathComponent("0.md"))
        let removed = await operations.changed(folder)
        let missing = await operations.changed(nil)
        XCTAssertTrue(removed)
        XCTAssertTrue(missing)
    }
}
