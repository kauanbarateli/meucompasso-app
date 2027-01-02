import Foundation
@testable import LocalImports
import ShellKit
import XCTest

final class StatementTests: XCTestCase {
    func testReturnsOnlyOriginalNameAndBytes() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        for name in ["Teste.CSV", "Teste.ofx"] {
            let url = root.appendingPathComponent(name)
            let bytes = Data(repeating: 0xE9, count: 2_000_000)
            try bytes.write(to: url)
            let raw = try StatementFile.read(url)
            let fields = try JSONDecoder().decode([String: String].self, from: raw)
            XCTAssertEqual(Ponte.resposta(.dados(raw), limiteDaResposta: 2_670_000)["ok"] as? Bool, true)
            XCTAssertEqual(fields, ["name": name, "content": bytes.base64EncodedString()])
            XCTAssertEqual(try Data(contentsOf: url), bytes)
        }
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path).count, 2)
    }

    func testWindows1252CSVPreservesBytesAndBase64Padding() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let csv = root.appendingPathComponent("Extrato.CSV")
        // “Café – 1 €” usa bytes de Windows-1252 que não formam texto UTF-8.
        var bytes = Data("Data;Descricao;Valor\r\n02/01/2027;Caf".utf8)
        bytes.append(contentsOf: [0xE9, 0x20, 0x96, 0x20, 0x31, 0x20, 0x80])
        bytes.append(Data(";1,00\r\n".utf8))
        try bytes.write(to: csv)
        let fields = try JSONDecoder().decode([String: String].self, from: StatementFile.read(csv))
        let content = try XCTUnwrap(fields["content"])
        XCTAssertEqual(content, bytes.base64EncodedString())
        XCTAssertTrue(content.hasSuffix("="))
        XCTAssertEqual(Data(base64Encoded: content), bytes)
        XCTAssertEqual(fields["name"], "Extrato.CSV")
        let ofx = root.appendingPathComponent("Extrato.OFX")
        try Data().write(to: ofx)
        XCTAssertThrowsError(try StatementFile.read(ofx)) { XCTAssertEqual($0 as? StatementFile.Issue, .invalid) }
        try Data("<OFX></OFX>".utf8).write(to: ofx)
        XCTAssertNoThrow(try StatementFile.read(ofx))
    }

    func testRejectsLargeFilesBinaryLinksAndOtherExtensions() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let csv = root.appendingPathComponent("Arquivo.csv")
        try Data(repeating: 65, count: 2_000_001).write(to: csv)
        XCTAssertThrowsError(try StatementFile.read(csv)) { XCTAssertEqual($0 as? StatementFile.Issue, .large) }
        try Data([0, 1]).write(to: csv)
        XCTAssertThrowsError(try StatementFile.read(csv))
        try Data("123".utf8).write(to: csv)
        let shortcut = root.appendingPathComponent("Outra.ofx")
        try FileManager.default.createSymbolicLink(at: shortcut, withDestinationURL: csv)
        XCTAssertThrowsError(try StatementFile.read(shortcut))
        let other = root.appendingPathComponent("Outro.pdf")
        try Data("123".utf8).write(to: other)
        XCTAssertThrowsError(try StatementFile.read(other))
    }
}
