import CoreGraphics
import CryptoKit
@testable import DadosLocais
import Darwin
import Foundation
import ImageIO
@testable import LocalBackup
import ShellKit
import SQLite3
import XCTest

final class BackupTests: XCTestCase {
    private let manager = FileManager.default
    private let date = Date(timeIntervalSince1970: 1_800_000_000)
    private var base: URL!
    private var live: URL!
    private var target: URL!
    private var notes: URL!
    private var engine: BackupEngine!

    override func setUpWithError() throws {
        base = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        live = base.appendingPathComponent("Dados", isDirectory: true)
        target = base.appendingPathComponent("Disco", isDirectory: true)
        notes = base.appendingPathComponent("Notas", isDirectory: true)
        _ = try LocalDatabase(directory: live)
        for url in [target!, notes!] { try manager.createDirectory(at: url, withIntermediateDirectories: false) }
        var calendar = Calendar(identifier: .iso8601)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        engine = BackupEngine(directory: live, scoped: false, calendar: calendar)
        try engine.configure(target, notes: nil)
    }

    override func tearDownWithError() throws {
        if let base { try manager.removeItem(at: base) }
    }

    private func tree() throws -> NotesTree {
        NotesTree((notes, try Folder(notes).handle))
    }

    func testRecoveryCodeAndPrivateStorage() throws {
        let (store, state) = try engine.configured()
        let text = Recovery.text(store.key)
        XCTAssertFalse(state.confirmed)
        XCTAssertTrue(text.count == 69)
        XCTAssertTrue(try Recovery.parse(text.lowercased().replacingOccurrences(of: "-", with: " ")) == store.key)
        XCTAssertThrowsError(try engine.confirm(String(text.dropLast())))
        let wrong = String(text.dropLast()) + (text.last == "A" ? "B" : "A")
        XCTAssertThrowsError(try engine.confirm(wrong))
        XCTAssertThrowsError(try engine.confirm(Recovery.text(SymmetricKey(size: .bits256))))
        try engine.confirm(text)
        XCTAssertTrue(try engine.configured().1.confirmed)
        XCTAssertTrue(try live.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
        let secret = live.appendingPathComponent("recovery.key")
        let info = try manager.attributesOfItem(atPath: secret.path)
        XCTAssertEqual((info[.posixPermissions] as? NSNumber)?.intValue, 0o600)
        try manager.setAttributes([.posixPermissions: 0o644], ofItemAtPath: secret.path)
        XCTAssertThrowsError(try engine.run(now: date, notes: nil))
        try manager.moveItem(at: secret, to: base.appendingPathComponent("guardada"))
        XCTAssertThrowsError(try engine.configure(target, notes: nil))
        XCTAssertFalse(manager.fileExists(atPath: secret.path))
    }

    func testOnlyLocalBridgeRequestsWithoutSuppliedPaths() throws {
        var fields = ["contract": Ponte.contrato, "type": "copiaLocal", "action": "estado"]
        for action in ["estado", "escolherPasta", "copiarAgora", "listar", "mostrarChave"] {
            fields["action"] = action
            XCTAssertNoThrow(try BackupRequest(fields))
            XCTAssertThrowsError(try BackupRequest(fields.merging(["path": "/"]) { _, new in new }))
            if case .success = Ponte.ler(fields) { XCTFail("O app conectado aceitou a cópia local") }
        }
        fields["action"] = "confirmarChave"
        XCTAssertThrowsError(try BackupRequest(fields))
        fields["chave"] = "teste"
        XCTAssertNoThrow(try BackupRequest(fields))
        fields["type"] = "copia"
        XCTAssertThrowsError(try BackupRequest(fields))
    }

    func testDatabaseCommitDuringExportDoesNotSplitTheSnapshot() throws {
        let db = try LocalDatabase(directory: live)
        let page = try XCTUnwrap(JSONSerialization.jsonObject(with: db.read(after: nil, revision: nil)) as? [String: Any])
        let revision = try XCTUnwrap(page["revisao"] as? String)
        let changes = (0..<40).map { i -> [String: Any] in
            ["id": "copia.tarefa~" + UUID().uuidString.lowercased(), "tipo": "gravar", "valor": ["i": i]]
        }
        var previous: [String: Data] = [:]
        try LocalSnapshot.read(directory: live, captured: {
            _ = try db.write(JSONSerialization.data(withJSONObject: changes), revision: revision)
        }) { _, name, bytes in previous[name] = bytes }
        XCTAssertEqual(previous.count, 2)
        XCTAssertEqual(previous["revisao"], Data(revision.utf8))
        var count = 0
        try LocalSnapshot.read(directory: live) { _, _, _ in count += 1 }
        XCTAssertEqual(count, 42)
    }

    func testBackupWhileASecondConnectionHoldsAnUncommittedWrite() throws {
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(live.appendingPathComponent("local.sqlite").path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        let pending = "BEGIN IMMEDIATE; DELETE FROM records WHERE id='marcos'"
        XCTAssertEqual(sqlite3_exec(db, pending, nil, nil, nil), SQLITE_OK)
        defer { sqlite3_exec(db, "ROLLBACK", nil, nil, nil) }
        XCTAssertEqual(sqlite3_changes(db), 1)
        let item = try engine.run(now: date, notes: nil)
        let input = try FileHandle(forReadingFrom: target.appendingPathComponent(item.name))
        var rows = Set<String>()
        try ArchiveReader.verify(input, id: item.id, key: engine.configured().0.key) { entry, _ in
            rows.insert(entry.name)
        }
        XCTAssertEqual(rows, ["marcos", "revisao"])
        XCTAssertEqual(sqlite3_get_autocommit(db), 0)
    }

    func testARefusedAttachmentOrHardLinkNeverPublishesAPartialTree() throws {
        let good = try engine.run(now: date, notes: tree())
        let outside = base.appendingPathComponent("Original.bin")
        let attachment = notes.appendingPathComponent("Anexo.bin")
        try Data([1, 2]).write(to: outside)
        try manager.linkItem(at: outside, to: attachment)
        XCTAssertThrowsError(try engine.run(now: date, notes: tree())) {
            XCTAssertEqual(BackupIssue.wrap($0), .notes)
        }
        try manager.moveItem(at: attachment, to: base.appendingPathComponent("Ligação"))
        try Data([3, 4]).write(to: attachment)
        XCTAssertEqual(chmod(attachment.path, 0), 0)
        defer { _ = chmod(attachment.path, 0o600) }
        XCTAssertThrowsError(try engine.run(now: date, notes: tree())) {
            XCTAssertEqual(BackupIssue.wrap($0), .notes)
        }
        XCTAssertEqual(try engine.list().map(\.id), [good.id])
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: target.path), [good.name])
    }

    func testCopiesAttachmentsHiddenAndDeletedFilesAndSkipsLinks() throws {
        let data = Data(repeating: 75, count: 2_100_000)
        for name in [".excluidas/Pai", "Vazia", "Caderno"] {
            try manager.createDirectory(at: notes.appendingPathComponent(name), withIntermediateDirectories: true)
        }
        try data.write(to: notes.appendingPathComponent("Caderno/Foto.bin"))
        let latin = Data([0x43, 0x61, 0x66, 0xe9, 10])
        try latin.write(to: notes.appendingPathComponent(".excluidas/Pai/Cafe.md"))
        try Data().write(to: notes.appendingPathComponent(".oculta"))
        try manager.createSymbolicLink(at: notes.appendingPathComponent("Atalho"), withDestinationURL: live)
        try manager.createSymbolicLink(at: notes.appendingPathComponent("Fora"), withDestinationURL: live.appendingPathComponent("local.key"))
        let item = try engine.run(now: date, notes: tree())
        let url = target.appendingPathComponent(item.name)
        let (store, _) = try engine.configured()
        let bytes = try Data(contentsOf: url)
        XCTAssertNil(bytes.range(of: Data("Caderno/Foto.bin".utf8)))
        XCTAssertNil(bytes.range(of: Data(repeating: 75, count: 100)))
        let recovery = try Recovery.parse(Recovery.text(store.key))
        XCTAssertTrue(bytes.range(of: recovery.withUnsafeBytes { Data($0) }) == nil)
        XCTAssertFalse(try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
        let file = try FileHandle(forReadingFrom: url)
        var files: [String: Data] = [:]
        var folders = Set<String>()
        try ArchiveReader.verify(file, id: item.id, key: recovery) { entry, block in
            if entry.kind == .directory { folders.insert(entry.name) }
            if entry.kind == .file { files[entry.name, default: Data()].append(block) }
        }
        XCTAssertEqual(folders, [".excluidas", ".excluidas/Pai", "Vazia", "Caderno"])
        XCTAssertEqual(files.count, 3)
        XCTAssertTrue(files["Caderno/Foto.bin"] == data)
        XCTAssertEqual(files[".excluidas/Pai/Cafe.md"], latin)
        XCTAssertEqual(files[".oculta"], Data())
        XCTAssertThrowsError(try engine.run(now: date, notes: nil))
        XCTAssertThrowsError(try engine.configure(notes, notes: tree()))
        XCTAssertThrowsError(try engine.configure(live, notes: nil))
        XCTAssertEqual(try engine.list().map(\.id), [item.id])
    }

    func testPhotoRowsAndBadDatabaseAuthentication() throws {
        let key = try LocalKey.read(live)
        let id = UUID().uuidString.lowercased()
        let photo = Data([2, 4, 5, 6])
        let context = Data("local\u{0}motor\u{0}records\u{0}1\u{0}photos\u{0}\(id)".utf8)
        let sealed = try XCTUnwrap(AES.GCM.seal(photo, using: key, authenticating: context).combined)
        let hex = sealed.map { String(format: "%02x", $0) }.joined()
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(live.appendingPathComponent("local.sqlite").path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        let sql = """
        CREATE TABLE local_photos(id TEXT PRIMARY KEY, body BLOB);
        INSERT INTO local_photos VALUES ('\(id)', X'\(hex)');
        """
        XCTAssertEqual(sqlite3_exec(db, sql, nil, nil, nil), SQLITE_OK)
        let item = try engine.run(now: date, notes: nil)
        let file = try FileHandle(forReadingFrom: target.appendingPathComponent(item.name))
        var restored = Data()
        try ArchiveReader.verify(file, id: item.id, key: engine.configured().0.key) { entry, block in
            if entry.kind == .local_photos && entry.name == id { restored.append(block) }
        }
        XCTAssertEqual(restored, photo)
        XCTAssertEqual(sqlite3_exec(db, "UPDATE local_photos SET body=X'00'", nil, nil, nil), SQLITE_OK)
        XCTAssertThrowsError(try engine.run(now: date, notes: nil))
        XCTAssertEqual(try engine.list().map(\.id), [item.id])
    }

    private func makePhoto(_ project: UUID) throws -> LocalPhoto {
        let canvas = try XCTUnwrap(CGContext(data: nil, width: 1600, height: 1200, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        canvas.fill(CGRect(x: 0, y: 0, width: 800, height: 1200))
        let source = base.appendingPathComponent("sintetica.jpg")
        let writer = try XCTUnwrap(CGImageDestinationCreateWithURL(source as CFURL, "public.jpeg" as CFString, 1, nil))
        CGImageDestinationAddImage(writer, try XCTUnwrap(canvas.makeImage()), nil)
        XCTAssertTrue(CGImageDestinationFinalize(writer))
        let request = try PhotoRequest(["contract": Ponte.contrato, "type": "fotos", "purpose": "capa_projeto",
            "owner_id": project.uuidString.lowercased(), "action": "recortar",
            "selection_id": UUID().uuidString.lowercased(), "x": 0, "y": 0, "width": 1, "height": 1])
        guard case .crop(_, let crop) = request.action else { throw BackupIssue.invalid }
        let slot = PhotoSlot.project(project)
        return try PhotoSelection(url: source, slot: slot).crop(crop)
    }

    func testPhotoSavedByTheAppEntersTheBackup() throws {
        let project = UUID()
        let slot = PhotoSlot.project(project)
        let photo = try makePhoto(project)
        // A tabela e a cifra são as do app, e não uma imitação delas.
        try LocalDatabase(directory: live).replacePhoto(slot, previous: nil, with: photo)
        let item = try engine.run(now: date, notes: nil)
        let file = try FileHandle(forReadingFrom: target.appendingPathComponent(item.name))
        var restored: [String: Data] = [:]
        try ArchiveReader.verify(file, id: item.id, key: engine.configured().0.key) { entry, block in
            if entry.kind == .local_photos { restored[entry.name, default: Data()].append(block) }
        }
        let id = photo.id.uuidString.lowercased()
        XCTAssertEqual(restored, [id: photo.data, slot.key: Data(id.utf8)])
        XCTAssertNil(try Data(contentsOf: target.appendingPathComponent(item.name)).range(of: photo.data.prefix(200)))
    }

    func testRejectsWrongKeyReplacedHeaderReorderedTruncatedOrExtraBlocks() throws {
        let first = try engine.run(now: date, notes: nil)
        let url = target.appendingPathComponent(first.name)
        let bytes = try Data(contentsOf: url)
        let key = try engine.configured().0.key
        let sample = base.appendingPathComponent("amostra")
        func rejected(_ data: Data, _ id: UUID, _ candidate: SymmetricKey) throws {
            try data.write(to: sample)
            let file = try FileHandle(forReadingFrom: sample)
            XCTAssertThrowsError(try ArchiveReader.verify(file, id: id, key: candidate))
        }
        try rejected(bytes, first.id, SymmetricKey(size: .bits256))
        try rejected(bytes, UUID(), key)
        try rejected(bytes.dropLast(), first.id, key)
        try rejected(bytes.dropLast(20), first.id, key)
        try rejected(bytes + Data([0]), first.id, key)
        for offset in [8, 51, 72, 85, 110, bytes.count - 1] {
            var altered = bytes
            altered[offset] ^= 1
            try rejected(altered, first.id, key)
        }
        func end(_ start: Int) -> Int {
            start + 20 + bytes[start..<(start + 4)].reduce(0) { ($0 << 8) | Int($1) }
        }
        let a = 85, b = end(a), c = end(b)
        var swapped = Data(bytes.prefix(a))
        swapped.append(bytes[b..<c])
        swapped.append(bytes[a..<b])
        swapped.append(bytes[c...])
        try rejected(swapped, first.id, key)
    }

    func testFailureBeforePublicationKeepsPreviousAndNeverCreatesMissingFolder() throws {
        let item = try engine.run(now: date, notes: nil)
        let url = target.appendingPathComponent(item.name)
        let original = try Data(contentsOf: url)
        XCTAssertThrowsError(try engine.run(now: date, notes: nil) { _, _ in
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
        }) { XCTAssertEqual(BackupIssue.wrap($0), .full) }
        XCTAssertThrowsError(try engine.run(now: date, notes: nil) { folder, name in
            try Data([1, 2, 3]).write(to: folder.url.appendingPathComponent(name))
        })
        XCTAssertThrowsError(try engine.run(now: date, notes: nil) { _, _ in throw CancellationError() })
        XCTAssertTrue(try Data(contentsOf: url) == original)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: target.path), [item.name])
        XCTAssertEqual(chmod(target.path, 0o555), 0)
        defer { _ = chmod(target.path, 0o700) }
        XCTAssertThrowsError(try engine.run(now: date, notes: nil)) { XCTAssertEqual(BackupIssue.wrap($0), .denied) }
        XCTAssertEqual(chmod(target.path, 0o700), 0)
        try manager.moveItem(at: target, to: base.appendingPathComponent("Anterior"))
        XCTAssertThrowsError(try engine.run(now: date, notes: nil)) { XCTAssertEqual(BackupIssue.wrap($0), .missing) }
        XCTAssertFalse(manager.fileExists(atPath: target.path))
        try manager.createDirectory(at: target, withIntermediateDirectories: false)
        XCTAssertThrowsError(try engine.run(now: date, notes: nil))
        XCTAssertTrue(try manager.contentsOfDirectory(atPath: target.path).isEmpty)
    }

    func testDailyAcrossReopeningManualAndConcurrentRequests() throws {
        let first = try engine.run(now: date, notes: nil, automatic: true) { _, _ in
            XCTAssertThrowsError(try self.engine.run(now: self.date, notes: nil)) {
                XCTAssertEqual(BackupIssue.wrap($0), .busy)
            }
        }
        let reopened = BackupEngine(directory: live, scoped: false, calendar: engine.calendar)
        XCTAssertFalse(try reopened.due(date))
        XCTAssertEqual(try reopened.run(now: date, notes: nil, automatic: true).id, first.id)
        let manual = try reopened.run(now: date.addingTimeInterval(30), notes: nil)
        XCTAssertNotEqual(manual.id, first.id)
        XCTAssertTrue(try reopened.due(date.addingTimeInterval(86400)))
        XCTAssertEqual(try reopened.list().map(\.id), [manual.id])
    }

    func testRetentionProtectsForeignSubstitutedLinkedAndDamagedFiles() throws {
        let other = target.appendingPathComponent("backup-\(UUID().uuidString.lowercased()).msbackup")
        try Data("vizinho".utf8).write(to: other)
        for day in 0..<42 {
            try engine.run(now: date.addingTimeInterval(Double(day * 86400)), notes: nil)
        }
        let kept = try engine.list()
        XCTAssertEqual(kept.count, 11)
        XCTAssertEqual(kept.prefix(7).map(\.instant), (35...41).reversed().map { date.addingTimeInterval(Double($0 * 86400)) })
        XCTAssertEqual(Set(kept.suffix(4).map { engine.calendar.component(.weekOfYear, from: $0.instant) }).count, 4)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: target.path).count, 12)
        let damaged = target.appendingPathComponent(kept[0].name)
        var data = try Data(contentsOf: damaged)
        data[100] ^= 1
        try data.write(to: damaged)
        let replacement = target.appendingPathComponent(kept[1].name)
        try Data("novo dono".utf8).write(to: replacement, options: .atomic)
        let linked = target.appendingPathComponent(kept[2].name)
        try manager.moveItem(at: linked, to: base.appendingPathComponent("fora"))
        try manager.createSymbolicLink(at: linked, withDestinationURL: other)
        for day in 42..<84 {
            try engine.run(now: date.addingTimeInterval(Double(day * 86400)), notes: nil)
        }
        XCTAssertTrue(try Data(contentsOf: damaged) == data)
        XCTAssertEqual(try String(contentsOf: replacement, encoding: .utf8), "novo dono")
        XCTAssertEqual(try String(contentsOf: other, encoding: .utf8), "vizinho")
        XCTAssertEqual(try manager.destinationOfSymbolicLink(atPath: linked.path), other.path)
        XCTAssertEqual(try engine.list().count, 11)
    }

    func testOnlyFinalPurgeOfPreviouslyDeletedProjectReleasesPhotoInSameCommit() throws {
        let db = try LocalDatabase(directory: live)
        let owner = UUID()
        let slot = PhotoSlot.project(owner)
        let key = "copia.projeto~" + owner.uuidString.lowercased()
        let photo = try makePhoto(owner)
        let unproven = UUID()
        let other = try makePhoto(unproven)
        try db.replacePhoto(slot, previous: nil, with: photo)
        try db.replacePhoto(.project(unproven), previous: nil, with: other)
        let erase = ["tipo": "apagar", "id": key]
        func save(deleted: Bool) -> [String: Any] {
            let date: Any = deleted ? "2027-01-01T00:00:00.000Z" as Any : NSNull()
            let value: [String: Any] = ["type": "projeto", "entity_id": owner.uuidString.lowercased(),
                                        "version": 1, "fields": ["deleted_at": date]]
            return ["tipo": "gravar", "id": key, "valor": value]
        }
        func apply(_ changes: [[String: Any]]) throws {
            let page = try JSONSerialization.jsonObject(with: db.read(after: nil, revision: nil))
            let revision = try XCTUnwrap((page as? [String: Any])?["revisao"] as? String)
            _ = try db.write(JSONSerialization.data(withJSONObject: changes), revision: revision)
        }
        try apply([save(deleted: false)])
        try apply([erase, save(deleted: true)])
        XCTAssertEqual(try db.photoID(slot), photo.id)
        try apply([erase, save(deleted: false)])
        XCTAssertTrue(try db.photoBytes(photo.id) == photo.data)
        try apply([erase, save(deleted: true)])
        XCTAssertThrowsError(try apply([erase, ["tipo": "invalido"]]))
        XCTAssertEqual(try db.photoID(slot), photo.id)
        try apply([erase, ["tipo": "apagar", "id": "copia.projeto~" + unproven.uuidString.lowercased()]])
        let reopened = try LocalDatabase(directory: live)
        XCTAssertNil(try reopened.photoID(slot))
        XCTAssertNil(try reopened.photoBytes(photo.id))
        XCTAssertEqual(try reopened.photoID(.project(unproven)), other.id)
        XCTAssertTrue(try reopened.photoBytes(other.id) == other.data)
    }

    func testBookPhotoStaysUntilPurgeOrUndoOfNewBook() throws {
        let db = try LocalDatabase(directory: live)
        let owner = UUID()
        let id = owner.uuidString.lowercased()
        let key = "copia.obra~" + id
        let image = try makePhoto(owner)
        let erase = ["tipo": "apagar", "id": key]
        func save(_ version: Int, deleted: Bool = false) -> [String: Any] {
            let date: Any = deleted ? "2027-01-01T00:00:00.000Z" as Any : NSNull()
            let value: [String: Any] = ["type": "obra", "entity_id": id, "version": version,
                                        "fields": ["kind": "book", "deleted_at": date]]
            return ["tipo": "gravar", "id": key, "valor": value]
        }
        func apply(_ changes: [[String: Any]]) throws {
            let page = try JSONSerialization.jsonObject(with: db.read(after: nil, revision: nil))
            let revision = try XCTUnwrap((page as? [String: Any])?["revisao"] as? String)
            _ = try db.write(JSONSerialization.data(withJSONObject: changes), revision: revision)
        }
        try apply([save(1)])
        try db.replacePhoto(.book(owner), previous: nil, with: image)
        try apply([erase])
        XCTAssertNil(try db.photoBytes(image.id))
        try apply([save(1)])
        try db.replacePhoto(.book(owner), previous: nil, with: image)
        try apply([erase, save(2, deleted: true)])
        XCTAssertEqual(try db.bookPhotos(), [id: image.id.uuidString.lowercased()])
        try apply([erase, save(3)])
        XCTAssertTrue(try db.photoBytes(image.id) == image.data)
        try apply([erase, save(4, deleted: true)])
        XCTAssertThrowsError(try apply([erase, ["tipo": "invalido"]]))
        XCTAssertEqual(try db.photoID(.book(owner)), image.id)
        try apply([erase])
        let reopened = try LocalDatabase(directory: live)
        XCTAssertNil(try reopened.photoBytes(image.id))
        XCTAssertEqual(try reopened.bookPhotos(), [:])
    }

    func testCatalogCoverKeepsItsAddressAcrossReopenAndRestore() throws {
        let image = try LocalDatabase.catalogThumbnail(makePhoto(UUID()).data)
        try LocalDatabase(directory: live).keepCover(731, bytes: image)
        XCTAssertTrue(try LocalDatabase(directory: live).cover(731) == image)
        let item = try engine.run(now: date, notes: nil)
        try LocalDatabase(directory: live).keepCover(732, bytes: image)
        let plan = try RestorePlan(url: target.appendingPathComponent(item.name),
                                   code: Recovery.text(engine.configured().0.key), scoped: false)
        XCTAssertEqual(plan.counts.photos, 1)
        _ = try engine.install(plan, confirmed: plan.token, notesParent: nil, backupFolder: nil)
        let restored = try LocalDatabase(directory: live)
        XCTAssertTrue(try restored.cover(731) == image)
        XCTAssertNil(try restored.cover(732))
        XCTAssertThrowsError(try restored.cover(-1))
    }

    func testRestoredCopyKeepsPhotoOfProjectInTrashUntilFinalPurge() throws {
        let owner = UUID()
        let slot = PhotoSlot.project(owner)
        let key = "copia.projeto~" + owner.uuidString.lowercased()
        let photo = try makePhoto(owner)
        let erase = ["tipo": "apagar", "id": key]
        func apply(_ changes: [[String: Any]]) throws {
            let db = try LocalDatabase(directory: live)
            let page = try JSONSerialization.jsonObject(with: db.read(after: nil, revision: nil))
            let revision = try XCTUnwrap((page as? [String: Any])?["revisao"] as? String)
            _ = try db.write(JSONSerialization.data(withJSONObject: changes), revision: revision)
        }
        try LocalDatabase(directory: live).replacePhoto(slot, previous: nil, with: photo)
        try apply([["tipo": "gravar", "id": key, "valor": [
            "type": "projeto", "entity_id": owner.uuidString.lowercased(), "version": 2,
            "fields": ["deleted_at": "2027-01-01T00:00:00.000Z"]]]])
        let item = try engine.run(now: date, notes: nil)
        try apply([erase])
        XCTAssertNil(try LocalDatabase(directory: live).photoID(slot))

        let plan = try RestorePlan(url: target.appendingPathComponent(item.name),
                                   code: Recovery.text(engine.configured().0.key), scoped: false)
        XCTAssertEqual(plan.counts.photos, 1)
        _ = try engine.install(plan, confirmed: plan.token, notesParent: nil, backupFolder: nil)
        let restored = try LocalDatabase(directory: live)
        XCTAssertEqual(try restored.photoID(slot), photo.id)
        XCTAssertTrue(try restored.photoBytes(photo.id) == photo.data)
        // A regra continua valendo no banco restaurado: a foto só sai com o projeto.
        try apply([erase])
        let emptied = try LocalDatabase(directory: live)
        XCTAssertNil(try emptied.photoID(slot))
        XCTAssertNil(try emptied.photoBytes(photo.id))
    }

    private func interruptedDraft() throws -> URL {
        let (store, initial) = try engine.configured()
        var state = initial
        let folder = try Folder(target)
        let id = UUID(), started = Int64(date.timeIntervalSince1970 * 1000)
        let name = ".backup-\(id.uuidString).part"
        let output = try folder.openFile(name, create: true)
        let draft = BackupDraft(id: id, date: started, file: DiskID(try Folder.details(output)))
        state.drafts = (state.drafts ?? []) + [draft]
        try store.save(state)
        let writer = try ArchiveWriter(output, id: id, date: started, key: store.key)
        try writer.row(table: "records", id: "marcos", data: Data("{}".utf8))
        try output.close()
        return target.appendingPathComponent(name)
    }

    func testCollectsOnlyAuthenticatedDraftAfterNewerPublishedCopy() throws {
        let draft = try interruptedDraft()
        let altered = try interruptedDraft()
        let replaced = try interruptedDraft()
        let linked = try interruptedDraft()
        let neighbor = target.appendingPathComponent(".backup-\(UUID().uuidString).part")
        try manager.copyItem(at: draft, to: neighbor)
        let original = try Data(contentsOf: draft)
        let previous = try Data(contentsOf: altered)
        try (previous + Data([1])).write(to: altered)
        try Data(contentsOf: replaced).write(to: replaced, options: .atomic)
        try manager.linkItem(at: linked, to: base.appendingPathComponent("segundo"))
        try engine.run(now: date.addingTimeInterval(-60), notes: nil)
        XCTAssertTrue(try Data(contentsOf: draft) == original)
        XCTAssertThrowsError(try engine.run(now: date.addingTimeInterval(10), notes: nil) { _, _ in
            throw BackupIssue.full
        })
        XCTAssertTrue(try Data(contentsOf: draft) == original)
        try engine.run(now: date.addingTimeInterval(60), notes: nil)
        XCTAssertFalse(manager.fileExists(atPath: draft.path))
        for url in [neighbor, altered, replaced, linked] { XCTAssertTrue(manager.fileExists(atPath: url.path)) }
        XCTAssertTrue(try Data(contentsOf: altered) == previous + Data([1]))
    }

    func testDraftReservationSurvivesInterruptionOrLostProofOfNewCopy() throws {
        let fresh = try engine.run(now: date.addingTimeInterval(10), notes: nil)
        let url = try interruptedDraft()
        let (store, state) = try engine.configured()
        let draft = try XCTUnwrap(state.drafts?.first)
        let folder = try Folder(target)
        var checks = 0
        XCTAssertFalse(draft.collect(in: folder, key: store.key, newer: fresh) {
            checks += 1
            return checks == 1
        })
        XCTAssertEqual(checks, 2)
        XCTAssertTrue(manager.fileExists(atPath: url.path))
        try folder.rename(draft.name, to: draft.reserved)
        var changed = try Data(contentsOf: target.appendingPathComponent(fresh.name))
        changed[changed.count - 1] ^= 1
        try changed.write(to: target.appendingPathComponent(fresh.name))
        var stale = state
        stale.collect(in: folder, key: store.key, calendar: engine.calendar)
        XCTAssertNotNil(try folder.info(draft.reserved))
        try engine.run(now: date.addingTimeInterval(20), notes: nil)
        XCTAssertNil(try folder.info(draft.reserved))
        XCTAssertTrue(try Data(contentsOf: target.appendingPathComponent(fresh.name)) == changed)
    }

    func testResumesVerifiedRetirementAndLeavesOtherDestinationUntouched() throws {
        let first = try engine.run(now: date, notes: nil)
        let old = target.appendingPathComponent(first.name)
        let reserved = target.appendingPathComponent(".retiring-" + UUID().uuidString)
        let neighbor = target.appendingPathComponent(".retiring-" + UUID().uuidString)
        try manager.copyItem(at: old, to: neighbor)
        try manager.moveItem(at: old, to: reserved)
        let second = try engine.run(now: date.addingTimeInterval(5), notes: nil)
        XCTAssertFalse(manager.fileExists(atPath: reserved.path))
        XCTAssertTrue(manager.fileExists(atPath: neighbor.path))
        let draft = try interruptedDraft()
        let bytes = try Data(contentsOf: draft)
        let destination = try Folder(base).createFolder("Outro")
        try engine.configure(destination.url, notes: nil)
        XCTAssertTrue(try engine.list().isEmpty)
        try engine.run(now: date.addingTimeInterval(10), notes: nil)
        XCTAssertTrue(manager.fileExists(atPath: target.appendingPathComponent(second.name).path))
        XCTAssertTrue(try Data(contentsOf: draft) == bytes)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: target.path).count, 3)
    }
}
