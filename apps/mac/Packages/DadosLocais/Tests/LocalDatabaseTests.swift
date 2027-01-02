@testable import DadosLocais
import Foundation
import SQLite3
import XCTest

final class LocalDatabaseTests: XCTestCase {
    private func directory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    private func page(_ db: LocalDatabase) throws -> [String: Any] {
        let data = try db.read(after: nil, revision: nil)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testDurabilityAndConflict() throws {
        let root = directory()
        let title = "Samambaia de ensaio"
        let id = "copia.prova~01990000-0000-7000-8000-000000000011"
        let row: [String: Any] = ["tipo": "gravar", "id": id, "valor": ["title": title]]
        let db = try LocalDatabase(directory: root)
        let initial = try XCTUnwrap(page(db)["revisao"] as? String)
        let broken = try JSONSerialization.data(withJSONObject: [row, ["tipo": "invalido"]])
        XCTAssertThrowsError(try db.write(broken, revision: initial))
        XCTAssertEqual(try (page(db)["linhas"] as? [Any])?.count, 1)
        let changes = try JSONSerialization.data(withJSONObject: [row])
        _ = try db.write(changes, revision: initial)
        XCTAssertThrowsError(try db.write(changes, revision: initial))
        let fresh = try LocalDatabase(directory: root)
        let rows = try XCTUnwrap(page(fresh)["linhas"] as? [[String: Any]])
        let saved = rows.first(where: { $0["id"] as? String == id })?["valor"] as? [String: String]
        XCTAssertEqual(saved?["title"], title)
        let bytes = try Data(contentsOf: root.appendingPathComponent("local.sqlite"))
        XCTAssertNil(bytes.range(of: Data(title.utf8)))
    }

    func testRefusesDamagedEmptyAndFutureWithoutWriting() throws {
        for version in [-1, 0, 2] {
            let root = directory()
            _ = try LocalDatabase(directory: root)
            let file = root.appendingPathComponent("local.sqlite")
            if version == -1 {
                try Data("ilegível".utf8).write(to: file)
            } else {
                var connection: OpaquePointer?
                XCTAssertEqual(sqlite3_open(file.path, &connection), SQLITE_OK)
                XCTAssertEqual(sqlite3_exec(connection, "PRAGMA user_version=\(version)", nil, nil, nil), SQLITE_OK)
                XCTAssertEqual(sqlite3_close(connection), SQLITE_OK)
            }
            let before = try Data(contentsOf: file)
            XCTAssertThrowsError(try LocalDatabase(directory: root)) { error in
                if version == 2 {
                    guard case LocalDatabase.Issue.future = error else { return XCTFail("Versão não detectada") }
                }
            }
            XCTAssertEqual(try Data(contentsOf: file), before)
        }
    }

    func testMissingOrInsecureKeyNeverReplacesData() throws {
        let root = directory()
        _ = try LocalDatabase(directory: root)
        let file = root.appendingPathComponent("local.sqlite")
        let before = try Data(contentsOf: file)
        let key = root.appendingPathComponent("local.key")
        let fm = FileManager.default
        let attrs = try fm.attributesOfItem(atPath: key.path)
        XCTAssertEqual((attrs[.posixPermissions] as? NSNumber)?.intValue, 0o600)
        try fm.setAttributes([.posixPermissions: 0o644], ofItemAtPath: key.path)
        XCTAssertThrowsError(try LocalDatabase(directory: root))
        try fm.moveItem(at: key, to: root.appendingPathComponent("guardada"))
        XCTAssertThrowsError(try LocalDatabase(directory: root)) { error in
            guard case LocalDatabase.Issue.key = error else { return XCTFail("Chave não detectada") }
        }
        XCTAssertFalse(fm.fileExists(atPath: key.path))
        try Data(repeating: 0, count: 32).write(to: key)
        try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: key.path)
        XCTAssertThrowsError(try LocalDatabase(directory: root))
        XCTAssertEqual(try Data(contentsOf: file), before)
    }

    func testMissingDatabaseStaysMissing() throws {
        let root = directory()
        _ = try LocalDatabase(directory: root)
        let file = root.appendingPathComponent("local.sqlite")
        try FileManager.default.moveItem(at: file, to: root.appendingPathComponent("anterior"))
        XCTAssertThrowsError(try LocalDatabase(directory: root))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
}
