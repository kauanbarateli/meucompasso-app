import DadosLocais
import Foundation
import XCTest

final class PaginationTests: XCTestCase {
    private struct Page: Decodable {
        struct Row: Decodable {
            struct Value: Decodable { let title: String? }
            let id: String
            let valor: Value
        }
        let fuso: String
        let revisao: String
        let linhas: [Row]
        let proxima: String?
    }

    private typealias Read = (String?, String?) throws -> Data
    private typealias Write = (Data, String) throws -> Data

    private func verify(sizes: [Int], text: String = "Ação \"A/B\"\n🌱", read: Read, write: Write) throws {
        // "marcos" é uma linha visível. "revisao" só pertence ao cabeçalho.
        let ids = (1..<sizes.reduce(0, +)).map {
            String(format: "copia.tarefa~01990000-0000-7000-8000-%012d", $0)
        }
        let changes: [[String: Any]] = ids.map {
            ["tipo": "gravar", "id": $0, "valor": ["title": text]]
        }
        let decoder = JSONDecoder()
        let initial = try decoder.decode(Page.self, from: read(nil, nil))
        _ = try write(JSONSerialization.data(withJSONObject: changes), initial.revisao)
        var received: [String] = []
        var after: String?
        var revision: String?
        for index in sizes.indices {
            let data = try read(after, revision)
            XCTAssertLessThanOrEqual(data.count, 500_000)
            let page = try decoder.decode(Page.self, from: data)
            if let revision { XCTAssertEqual(page.revisao, revision) }
            revision = page.revisao
            XCTAssertEqual(page.linhas.count, sizes[index])
            XCTAssertEqual(page.fuso, initial.fuso)
            XCTAssertTrue(page.linhas.allSatisfy { $0.id == "marcos" || $0.valor.title == text })
            received += page.linhas.map(\.id)
            if index == sizes.count - 1 {
                XCTAssertNil(page.proxima)
            } else {
                after = try XCTUnwrap(page.proxima)
                XCTAssertEqual(after, received.last)
            }
        }
        XCTAssertEqual(received, ids + ["marcos"])
        XCTAssertThrowsError(try read(ids.first, initial.revisao)) { error in
            guard case FalhaDoArmazemDoMotor.revisaoAntiga = error else { return XCTFail("Erro inesperado") }
        }
    }

    private func local() throws -> LocalDatabase {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        return try LocalDatabase(directory: directory)
    }

    func testTwoFullLocalPagesStopWithoutAnEmptyPage() throws {
        let db = try local()
        try verify(sizes: [1_000, 1_000], read: db.read, write: db.write)
    }

    func testPartialLastLocalPage() throws {
        let db = try local()
        try verify(sizes: [1_000, 3], read: db.read, write: db.write)
    }

    private func withConnectedStore(_ test: (Read, Write) throws -> Void) throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var keys: [String: Data] = [:]
        let copy = try CopiaPorTitular(
            pasta: directory, titular: "ensaio",
            chaves: ChavesDaCopia(
                ler: { keys[$0] }, abrir: { keys[$0] }, guardar: { keys[$1] = $0 },
                apagar: { keys[$0] = nil }, nomes: { Array(keys.keys) }))
        let generation = try copy.preparar()
        let store = try ArmazemDoMotor(geracao: generation)
        let read: Read = {
            try store.ler(geracao: generation, depois: $0, revisao: $1, fuso: "America/Fortaleza")
        }
        try test(read, store.aplicar)
    }

    func testConnectedAppKeepsHundredRows() throws {
        try withConnectedStore { try verify(sizes: [100, 100], read: $0, write: $1) }
    }

    func testByteLimitIncludesKeysAndPageMetadata() throws {
        let db = try local()
        // Os dois textos cabem juntos. A resposta com os identificadores já não cabe.
        let text = String(repeating: "á", count: 124_965)
        try verify(sizes: [1, 2], text: text, read: db.read, write: db.write)
        try withConnectedStore { try verify(sizes: [1, 2], text: text, read: $0, write: $1) }
    }

    private func verifyOversizedRow(read: Read, write: Write) throws {
        let ids = (1...3).map { String(format: "fila.01990000-0000-7000-8000-%012d", $0) }
        // As aspas escapadas duplicam o tamanho do texto na fila, como numa nota serializada.
        let large = String(repeating: "\"", count: 500_000)
        let titles = ["Antes", large, "Depois"]
        let changes: [[String: Any]] = ids.indices.map {
            ["tipo": "gravar", "id": ids[$0], "valor": ["title": titles[$0]]]
        }
        let decoder = JSONDecoder()
        let initial = try decoder.decode(Page.self, from: read(nil, nil))
        _ = try write(JSONSerialization.data(withJSONObject: changes), initial.revisao)

        let first = try decoder.decode(Page.self, from: read(nil, nil))
        XCTAssertEqual(first.linhas.map(\.id), [ids[0]])
        XCTAssertEqual(first.linhas.first?.valor.title, titles[0])
        XCTAssertEqual(first.proxima, ids[0])

        let data = try read(XCTUnwrap(first.proxima), first.revisao)
        XCTAssertGreaterThan(data.count, 1_000_000)
        let middle = try decoder.decode(Page.self, from: data)
        XCTAssertEqual(middle.linhas.map(\.id), [ids[1]])
        XCTAssertTrue(middle.linhas.first?.valor.title == large)
        XCTAssertEqual(middle.proxima, ids[1])

        let last = try decoder.decode(Page.self, from: read(XCTUnwrap(middle.proxima), first.revisao))
        XCTAssertEqual(last.linhas.map(\.id), [ids[2], "marcos"])
        XCTAssertEqual(last.linhas.first?.valor.title, titles[2])
        XCTAssertNil(last.proxima)
    }

    func testOversizedLocalRowKeepsNextPage() throws {
        let db = try local()
        try verifyOversizedRow(read: db.read, write: db.write)
    }

    func testOversizedConnectedRowKeepsNextPage() throws {
        try withConnectedStore(verifyOversizedRow)
    }
}
