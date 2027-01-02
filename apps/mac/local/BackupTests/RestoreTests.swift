import CryptoKit
@testable import DadosLocais
import Darwin
import Foundation
@testable import LocalBackup
import ShellKit
import XCTest

final class RestoreTests: XCTestCase {
    private let manager = FileManager.default
    private var root: URL!
    private var source: URL!
    private var target: URL!
    private var notes: URL!
    private var live: URL!
    private var engine: BackupEngine!
    private var key: SymmetricKey!
    private var code: String { Recovery.text(key) }

    override func setUpWithError() throws {
        root = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        source = root.appendingPathComponent("Origem", isDirectory: true)
        target = root.appendingPathComponent("Disco", isDirectory: true)
        notes = root.appendingPathComponent("Notas", isDirectory: true)
        live = root.appendingPathComponent("Novo", isDirectory: true)
        _ = try LocalDatabase(directory: source)
        for url in [target!, notes!] { try manager.createDirectory(at: url, withIntermediateDirectories: false) }
        engine = BackupEngine(directory: live, scoped: false)
        key = SymmetricKey(size: .bits256)
    }

    override func tearDownWithError() throws {
        key = nil
        if let root { try manager.removeItem(at: root) }
    }

    private func archive(version: UInt8 = 2, append: (ArchiveWriter) throws -> Void = { _ in }) throws -> URL {
        let url = target.appendingPathComponent(UUID().uuidString)
        let file = try Folder(target).openFile(url.lastPathComponent, create: true)
        let writer = try ArchiveWriter(file, id: UUID(), date: 1_800_000_000_000, key: key, version: version)
        try LocalSnapshot.read(directory: source) { try writer.row(table: $0, id: $1, data: $2) }
        try append(writer)
        _ = try writer.finish()
        return url
    }

    private func rows(_ directory: URL) throws -> [String: Data] {
        var contents = [String: Data]()
        try LocalSnapshot.read(directory: directory) { contents[$0 + "/" + $1] = $2 }
        return contents
    }

    func testFreshEnvironmentReopensNotesAndRunsDailyWithNewDatabaseKey() throws {
        let input = BackupEngine(directory: source, scoped: false)
        let tree = NotesTree((notes, try Folder(notes).handle))
        try input.configure(target, notes: tree)
        try manager.createDirectory(at: notes.appendingPathComponent(".excluidas/Pai"), withIntermediateDirectories: true)
        try manager.createDirectory(at: notes.appendingPathComponent("Vazia"), withIntermediateDirectories: false)
        let contents = [".excluidas/Pai/Antiga.md": Data([0xe9, 10]), ".oculta": Data(),
                        "Anexo.bin": Data(repeating: 0xa1, count: 2_100_003), "Hoje.md": Data("Hoje".utf8)]
        for (name, bytes) in contents { try bytes.write(to: notes.appendingPathComponent(name)) }
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let item = try input.run(now: now, notes: tree)
        let saved = try input.configured().0.key
        let plan = try RestorePlan(url: target.appendingPathComponent(item.name), code: Recovery.text(saved), scoped: false)
        XCTAssertEqual(plan.header.date, 1_800_000_000_000)
        XCTAssertEqual(plan.counts.markdown, 2)
        XCTAssertEqual(plan.counts.files, 4)
        XCTAssertEqual(plan.counts.folders, 3)
        XCTAssertFalse(manager.fileExists(atPath: live.path))
        let result = try engine.install(plan, confirmed: plan.token, notesParent: root, backupFolder: target)
        XCTAssertNil(result.previous)
        let active = root.appendingPathComponent(try XCTUnwrap(result.notes), isDirectory: true)
        for (name, bytes) in contents {
            XCTAssertTrue(try Data(contentsOf: active.appendingPathComponent(name)) == bytes)
        }
        XCTAssertTrue(try manager.contentsOfDirectory(atPath: active.appendingPathComponent("Vazia").path).isEmpty)
        XCTAssertTrue(try LocalKey.read(live) != LocalKey.read(source))
        XCTAssertTrue(try rows(live) == rows(source))
        XCTAssertEqual(BackupBridge.notesBase(directory: live, legacy: root), live)
        XCTAssertTrue(try engine.configured().0.key == saved)
        XCTAssertTrue(try engine.configured().1.confirmed)
        let next = try engine.run(now: now, notes: NotesTree((active, try Folder(active).handle)), automatic: true)
        XCTAssertEqual(try engine.list().map(\.id), [next.id])
        XCTAssertFalse(try engine.due(now))
    }

    func testVersionOneUpgradesOnNextDailyAndPreservesOldSetupAndPhotoReference() throws {
        _ = try LocalDatabase(directory: live)
        try engine.configure(target, notes: nil)
        let oldKey = try engine.configured().0.key
        let old = try rows(live)
        let oldBackup = try engine.run(now: Date(), notes: nil)
        let photo = UUID().uuidString.lowercased()
        let bytes = Data([1, 7, 8, 4])
        let url = try archive(version: 1) { writer in
            try writer.row(table: "local_photos", id: photo, data: bytes)
            try writer.row(table: "local_photos", id: "profile", data: Data(photo.utf8))
        }
        let plan = try RestorePlan(url: url, code: code, scoped: false)
        XCTAssertEqual(plan.header.version, 1)
        XCTAssertEqual(plan.counts.photos, 1)
        XCTAssertFalse(plan.counts.hasNotes)
        XCTAssertTrue(try rows(live) == old)
        let result = try engine.install(plan, confirmed: plan.token, notesParent: nil, backupFolder: nil)
        let previous = root.appendingPathComponent(try XCTUnwrap(result.previous), isDirectory: true)
        XCTAssertTrue(try rows(previous) == old)
        XCTAssertEqual(try RestoredData.read(live)?.previous, previous.lastPathComponent)
        XCTAssertTrue(try engine.configured().0.key == oldKey)
        XCTAssertNil(try Folder(live).info("notes-folder.json"))
        XCTAssertEqual(BackupBridge.notesBase(directory: live, legacy: root), live)
        XCTAssertTrue(try rows(live)["local_photos/" + photo] == bytes)
        XCTAssertTrue(try rows(live)["local_photos/profile"] == Data(photo.utf8))
        let fresh = try engine.run(now: Date(), notes: nil, automatic: true)
        let upgraded = try RestorePlan(url: target.appendingPathComponent(fresh.name),
                                       code: Recovery.text(oldKey), scoped: false)
        XCTAssertEqual(upgraded.header.version, 2)
        XCTAssertTrue(manager.fileExists(atPath: target.appendingPathComponent(oldBackup.name).path))
    }

    func testRejectionsNeverInstallOrChangeTheOpenDatabase() throws {
        _ = try LocalDatabase(directory: live)
        let before = try rows(live)
        let url = try archive()
        let original = try Data(contentsOf: url)
        let identity = try Folder(live).identity
        func refused(_ data: Data, _ input: String, _ error: BackupIssue) throws {
            try data.write(to: url)
            XCTAssertThrowsError(try RestorePlan(url: url, code: input, scoped: false)) {
                XCTAssertEqual(BackupIssue.wrap($0), error)
            }
            XCTAssertEqual(try Folder(live).identity, identity)
            XCTAssertTrue(try rows(live) == before)
        }
        try refused(original, Recovery.text(SymmetricKey(size: .bits256)), .key)
        try refused(Data(original.dropLast(1)), code, .truncated)
        try refused(Data(original.prefix(50)), code, .truncated)
        var tampered = original
        tampered[tampered.count - 1] ^= 1
        try refused(tampered, code, .invalid)
        tampered[8] = 3
        try refused(tampered, code, .version)
        try original.write(to: url)
        let checked = try RestorePlan(url: url, code: code, scoped: false)
        XCTAssertThrowsError(try engine.install(checked, confirmed: UUID(), notesParent: nil, backupFolder: target)) {
            XCTAssertEqual(BackupIssue.wrap($0), .confirmation)
        }
        try tampered.write(to: url, options: .atomic)
        XCTAssertThrowsError(try engine.install(checked, confirmed: checked.token, notesParent: nil, backupFolder: target)) {
            XCTAssertEqual(BackupIssue.wrap($0), .changed)
        }
        XCTAssertTrue(try rows(live) == before)
    }

    func testUnsafePathsDuplicateRowsUnknownParentsAndAttachmentsCannotBecomeLinks() throws {
        for path in ["..", "Pai/../Fora", "/Fora", "./a", "Pai//x", "a\u{0}b"] {
            XCTAssertThrowsError(try BackupEntry(kind: .file, name: path, bytes: 0).validate())
        }
        for path in ["Pai/Filho", "..\\x", "a"] {
            let url = try archive { writer in
                try writer.append(BackupEntry(kind: .notes, name: "", bytes: 0))
                try writer.append(BackupEntry(kind: .file, name: "a", bytes: 0))
                try writer.append(BackupEntry(kind: .file, name: path, bytes: 0))
            }
            XCTAssertThrowsError(try RestorePlan(url: url, code: code, scoped: false))
        }
        let duplicate = try archive { try $0.row(table: "records", id: "marcos", data: Data("{}".utf8)) }
        XCTAssertThrowsError(try RestorePlan(url: duplicate, code: code, scoped: false))
        let rootFolder = try Folder(notes)
        let tree = RestoredTree(rootFolder)
        try tree.write(BackupEntry(kind: .directory, name: "Pai", bytes: 0), Data(), first: true, last: true)
        try rootFolder.rename("Pai", to: "Guardado")
        try manager.createSymbolicLink(at: notes.appendingPathComponent("Pai"), withDestinationURL: target)
        XCTAssertThrowsError(try tree.write(BackupEntry(kind: .file, name: "Pai/Nova", bytes: 0),
                                            Data(), first: true, last: true))
        XCTAssertFalse(manager.fileExists(atPath: target.appendingPathComponent("Nova").path))
        XCTAssertThrowsError(try rootFolder.createFolder("Guardado"))
    }

    func testPublicationRefusesUnrestorablePathsAndRetainsTheLastCopy() throws {
        _ = try LocalDatabase(directory: live)
        try engine.configure(target, notes: nil)
        let previous = try engine.run(now: Date(), notes: nil)
        try Data([44]).write(to: notes.appendingPathComponent("..\\fora"))
        let tree = NotesTree((notes, try Folder(notes).handle))
        XCTAssertThrowsError(try engine.run(now: Date(), notes: tree))
        XCTAssertEqual(try engine.list().map(\.id), [previous.id])
    }

    func testAttachmentChangedBeforeSwapLeavesOldGenerationActive() throws {
        _ = try LocalDatabase(directory: live)
        let before = try rows(live)
        let url = try archive { writer in
            try writer.append(BackupEntry(kind: .notes, name: "", bytes: 0))
            try writer.append(BackupEntry(kind: .file, name: "Nota.md", bytes: 1)) { _ in Data([45]) }
        }
        let plan = try RestorePlan(url: url, code: code, scoped: false)
        var changed = false
        XCTAssertThrowsError(try engine.install(plan, confirmed: plan.token, notesParent: notes, backupFolder: target) { step in
            if step == .beforeSwap {
                do {
                    let contents = try self.manager.contentsOfDirectory(at: self.notes, includingPropertiesForKeys: nil)
                    let folder = try XCTUnwrap(contents.first)
                    try Data([1, 2]).write(to: folder.appendingPathComponent("Nota.md"))
                    changed = true
                } catch { XCTFail("Não foi possível provocar a mudança") }
            }
        }) { XCTAssertEqual(BackupIssue.wrap($0), .changed) }
        XCTAssertTrue(changed)
        XCTAssertTrue(try rows(live) == before)
        XCTAssertNil(try RestoredData.read(live))
    }

    func testRestoreRequiresExplicitBooleanAndOpaqueID() throws {
        var fields: [String: Any] = ["contract": Ponte.contrato, "type": "copiaLocal", "action": "restaurar",
                                     "id": UUID().uuidString, "confirmado": true]
        XCTAssertNoThrow(try BackupRequest(fields))
        for invalid in [false, 1, "sim"] as [Any] {
            fields["confirmado"] = invalid
            XCTAssertThrowsError(try BackupRequest(fields))
        }
        fields["confirmado"] = true
        fields["caminho"] = "externo"
        XCTAssertThrowsError(try BackupRequest(fields))
    }
}
