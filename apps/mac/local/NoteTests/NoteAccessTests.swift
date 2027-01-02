import Darwin
import Foundation
import ShellKit
import XCTest
@testable import NoteFiles

final class NoteAccessTests: XCTestCase {
    private func fixture() throws -> URL {
        let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: false)
        addTeardownBlock { try FileManager.default.removeItem(at: base) }
        return base
    }

    func testDeniedFileAndSubtreeDoNotHideNeighborsOrLookDeleted() async throws {
        let base = try fixture()
        let folder = try NoteFolder(base)
        let ops = NoteOperations()
        let data = Data("Rascunho".utf8)
        for name in ["A.md", "B.md", "Caderno/C.md", "Outro/D.md", ".excluidas/Pai/E.md"] {
            _ = try folder.write(name, data: data, expected: nil)
        }
        let before = try folder.inventory()
        let denied = ["B.md", "Caderno", ".excluidas/Pai"]
        func permissions(_ deny: Bool) {
            for name in denied {
                let mode: mode_t = name == "B.md" ? 0o600 : 0o700
                XCTAssertEqual(chmod(base.appendingPathComponent(name).path, deny ? 0 : mode), 0)
            }
        }
        permissions(true)
        defer { permissions(false) }
        let during = try folder.inventory()
        XCTAssertNotEqual(before, during)
        XCTAssertEqual(during.inaccessible, ["Caderno", ".excluidas/Pai"])
        XCTAssertEqual(try folder.list().map(\.caminho), ["A.md", "Outro/D.md"])
        let reply = try await ops.run(.list(nil), in: folder)
        let inventory = try XCTUnwrap(Ponte.resposta(reply)["data"] as? [String: Any])
        XCTAssertEqual(inventory["inacessiveis"] as? [String], denied.sorted())
        XCTAssertEqual(inventory["pastas"] as? [String], ["Outro"])
        XCTAssertEqual((inventory["arquivos"] as? [[String: Any]])?.count, 2)
        XCTAssertThrowsError(try folder.read("B.md")) { XCTAssertEqual($0 as? NoteError, .readOnly) }
        permissions(false)
        XCTAssertEqual(try folder.scan().inaccessible, [])
        XCTAssertEqual(try folder.list().count, 5)
        XCTAssertEqual(try folder.read("Caderno/C.md").block, data)
        XCTAssertEqual(try folder.read("B.md").block, data)
        XCTAssertEqual(chmod(base.path, 0), 0)
        defer { _ = chmod(base.path, 0o700) }
        XCTAssertThrowsError(try folder.list())
        XCTAssertThrowsError(try folder.inventory())
    }

    func testTrashMirrorsNestedFoldersWithoutFollowingLinksOrCreatingOutsideTrash() throws {
        let base = try fixture()
        let folder = try NoteFolder(base)
        let path = "Pai/Filho/Nota.md"
        let destination = ".excluidas/" + path
        let data = Data("Original".utf8)
        XCTAssertThrowsError(try folder.write(path, data: data, expected: nil))
        XCTAssertFalse(FileManager.default.fileExists(atPath: base.appendingPathComponent("Pai").path))
        try FileManager.default.createDirectory(at: base.appendingPathComponent("Pai/Filho"),
                                                withIntermediateDirectories: true)
        let hash = try folder.write(path, data: data, expected: nil)
        try folder.move(path, to: destination, expected: hash)
        XCTAssertEqual(try folder.read(destination).block, data)
        try folder.move(destination, to: path, expected: hash)
        let outside = try fixture()
        try FileManager.default.createSymbolicLink(at: base.appendingPathComponent(".excluidas/Atalho"),
                                                  withDestinationURL: outside)
        XCTAssertThrowsError(try folder.move(path, to: ".excluidas/Atalho/Filho/Nota.md", expected: hash))
        XCTAssertEqual(try folder.read(path).hash, hash)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: outside.path), [])
    }

    func testRestoreRecreatesOnlyOriginalParentsAndRejectsSubstitutedLink() throws {
        let base = try fixture()
        let outside = try fixture()
        let folder = try NoteFolder(base)
        let manager = FileManager.default
        let child = base.appendingPathComponent("Pai/Filho")
        try manager.createDirectory(at: child, withIntermediateDirectories: true)
        let name = "Pai/Filho/A.md"
        let trash = ".excluidas/" + name
        let bytes = Data("Nota".utf8)
        let hash = try folder.write(name, data: bytes, expected: nil)
        try folder.move(name, to: trash, expected: hash)
        try manager.moveItem(at: child, to: base.appendingPathComponent("Guardada"))
        XCTAssertThrowsError(try folder.move(trash, to: "Pai/Outra/A.md", expected: hash))
        try manager.createSymbolicLink(at: child, withDestinationURL: outside)
        XCTAssertThrowsError(try folder.move(trash, to: name, expected: hash))
        XCTAssertTrue(try manager.contentsOfDirectory(atPath: outside.path).isEmpty)
        try manager.moveItem(at: child, to: base.appendingPathComponent("Atalho"))
        try folder.move(trash, to: name, expected: hash)
        XCTAssertEqual(try folder.read(name).block, bytes)
        XCTAssertThrowsError(try folder.read(trash))
    }

    @discardableResult
    private func runTool(_ path: String, _ arguments: [String]) throws -> String {
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = arguments
        process.standardOutput = pipe
        try process.run()
        let output = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            XCTFail("Falhou \(path) \(arguments.first ?? "")")
            throw NoteError.io
        }
        return String(decoding: output, as: UTF8.self)
    }

    func testEditAndTouchKeepFinderTagsAttributesPermissionsCreationAndACL() throws {
        let base = try fixture()
        let folder = try NoteFolder(base)
        let name = "Sol.md"
        let path = base.appendingPathComponent(name).path
        let data = Data("Novo texto".utf8)
        var hash = try folder.write(name, data: Data("Antes".utf8), expected: nil)
        let tags = try PropertyListSerialization.data(fromPropertyList: ["Mar\n4"], format: .binary, options: 0)
        let attrs = ["com.apple.metadata:_kMDItemUserTags": tags, "org.example.atributo": Data([1, 2, 3])]
        for (key, bytes) in attrs {
            let status = bytes.withUnsafeBytes { setxattr(path, key, $0.baseAddress!, $0.count, 0, 0) }
            XCTAssertEqual(status, 0)
        }
        XCTAssertEqual(chmod(path, 0o644), 0)
        try runTool("/bin/chmod", ["+a", "everyone deny execute", path])
        func acl() throws -> [String] {
            try runTool("/bin/ls", ["-le", path]).split(separator: "\n").dropFirst().map { String($0) }
        }
        let rules = try acl()
        XCTAssertFalse(rules.isEmpty)
        // A segunda gravação repete os bytes, como acontece antes de excluir.
        for _ in 0..<2 {
            let old = Date(timeIntervalSince1970: 1_700_000_000)
            try FileManager.default.setAttributes([.modificationDate: old], ofItemAtPath: path)
            var before = stat()
            XCTAssertEqual(lstat(path, &before), 0)
            hash = try folder.write(name, data: data, expected: hash)
            var edited = stat()
            XCTAssertEqual(lstat(path, &edited), 0)
            XCTAssertEqual(edited.st_mode & 0o777, 0o644)
            XCTAssertEqual(edited.st_birthtimespec.tv_sec, before.st_birthtimespec.tv_sec)
            XCTAssertEqual(edited.st_birthtimespec.tv_nsec, before.st_birthtimespec.tv_nsec)
            XCTAssertGreaterThan(edited.st_mtimespec.tv_sec, before.st_mtimespec.tv_sec)
            XCTAssertEqual(try folder.read(name).block, data)
            XCTAssertEqual(try acl(), rules)
            for (key, bytes) in attrs {
                var buffer = [UInt8](repeating: 0, count: bytes.count)
                XCTAssertEqual(getxattr(path, key, &buffer, bytes.count, 0, 0), bytes.count)
                XCTAssertEqual(Data(buffer), bytes)
            }
        }
    }

    func testReadOnlyAPFSVolumeAllowsReadingButRefusesChanges() throws {
        guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" else {
            throw XCTSkip("Volume sintético só no Mac do GitHub")
        }
        let base = try fixture()
        let source = base.appendingPathComponent("Origem")
        let mount = base.appendingPathComponent("Montagem")
        let image = base.appendingPathComponent("Leitura.dmg").path
        for dir in [source, mount] {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        }
        let text = Data("Sem alteração".utf8)
        let origin = try NoteFolder(source)
        let hash = try origin.write("A.md", data: text, expected: nil)
        _ = try origin.write(".excluidas/B.md", data: text, expected: nil)
        let tool = "/usr/bin/hdiutil"
        try runTool(tool, ["create", "-quiet", "-fs", "APFS", "-size", "128m", "-volname", "Leitura",
                           "-srcfolder", source.path, "-format", "UDRO", image])
        try runTool(tool, ["attach", "-quiet", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount.path, image])
        defer { _ = try? runTool(tool, ["detach", "-quiet", mount.path]) }
        let folder = try NoteFolder(mount)
        XCTAssertThrowsError(try folder.write("A.md", data: Data(), expected: hash)) {
            XCTAssertEqual($0 as? NoteError, .readOnly)
        }
        XCTAssertThrowsError(try folder.move("A.md", to: "C.md", expected: hash)) {
            XCTAssertEqual($0 as? NoteError, .readOnly)
        }
        XCTAssertThrowsError(try folder.delete(".excluidas/B.md", expected: hash)) {
            XCTAssertEqual($0 as? NoteError, .readOnly)
        }
        XCTAssertEqual(try folder.read("A.md").block, text)
        XCTAssertEqual(try folder.read(".excluidas/B.md").block, text)
    }

    func testSavedSelectionOnlyAcceptsADeviceChangeWithTheSameVolumeUUID() throws {
        let id = UUID()
        var info = stat()
        info.st_dev = 16777294
        let identity = FileIdentity(info)
        let path = "/Volumes/Ensaio/Notas"
        let saved = FolderAccess.Selection(bookmark: Data(), path: path, identity: identity, volumeUUID: id)
        let stored = try JSONDecoder().decode(FolderAccess.Selection.self, from: JSONEncoder().encode(saved))
        XCTAssertFalse(stored.matches(path: path, identity: identity, volumeUUID: UUID()))
        XCTAssertFalse(stored.matches(path: path, identity: identity, volumeUUID: nil))
        let legacy = FolderAccess.Selection(bookmark: Data(), path: path, identity: identity, volumeUUID: nil)
        let bytes = try JSONEncoder().encode(legacy)
        let previous = try JSONDecoder().decode(FolderAccess.Selection.self, from: bytes)
        XCTAssertTrue(previous.matches(path: path, identity: identity, volumeUUID: nil))
        info.st_dev = 16777298
        XCTAssertTrue(stored.matches(path: path, identity: FileIdentity(info), volumeUUID: id))
        XCTAssertFalse(previous.matches(path: path, identity: FileIdentity(info), volumeUUID: nil))
        XCTAssertFalse(previous.matches(path: path, identity: FileIdentity(info), volumeUUID: id))
        XCTAssertFalse(stored.matches(path: path + "2", identity: FileIdentity(info), volumeUUID: id))
        info.st_ino += 1
        XCTAssertFalse(stored.matches(path: path, identity: FileIdentity(info), volumeUUID: id))
    }

    @MainActor
    func testTwoAPFSVolumesWithTheSameNameAndMountPoint() async throws {
        guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" else {
            throw XCTSkip("Volumes sintéticos só no Mac do GitHub")
        }
        let base = try fixture()
        let mount = base.appendingPathComponent("montagem")
        let url = mount.appendingPathComponent("Notas")
        func disk(_ args: [String]) throws { try runTool("/usr/bin/hdiutil", args) }
        let a = base.appendingPathComponent("a.dmg").path
        let b = base.appendingPathComponent("b.dmg").path
        for image in [a, b] {
            try disk(["create", "-quiet", "-size", "128m", "-fs", "APFS", "-volname", "Ensaio", image])
        }
        func attach(_ image: String, at point: URL) throws {
            try FileManager.default.createDirectory(at: point, withIntermediateDirectories: true)
            try disk(["attach", "-quiet", "-nobrowse", "-noautoopen", "-mountpoint", point.path, image])
        }
        func selection(_ image: String) throws -> FolderAccess.Selection {
            try attach(image, at: mount)
            defer { try? disk(["detach", "-quiet", mount.path]) }
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            let id = try XCTUnwrap(FolderAccess.volumeID(at: url))
            return FolderAccess.Selection(bookmark: Data(), path: url.path, identity: try NoteFolder(url).identity,
                                          volumeUUID: id)
        }
        let first = try selection(a)
        let other = try selection(b)
        XCTAssertNotEqual(first.volumeUUID, other.volumeUUID)
        XCTAssertFalse(first.matches(path: other.path, identity: other.identity, volumeUUID: other.volumeUUID))
        let occupied = base.appendingPathComponent("outro")
        try attach(b, at: occupied)
        defer { try? disk(["detach", "-quiet", occupied.path]) }
        let back = try selection(a)
        XCTAssertTrue(first.matches(path: back.path, identity: back.identity, volumeUUID: back.volumeUUID))
    }
}
