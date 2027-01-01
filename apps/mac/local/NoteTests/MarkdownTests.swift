import Darwin
import Foundation
import XCTest
@testable import NoteFiles

final class MarkdownTests: XCTestCase {
    private let manager = FileManager.default
    private var base: URL!
    private var url: URL!
    private var folder: NoteFolder!
    private let text = Data("# Sol\n\nOlá 🌊".utf8)

    override func setUpWithError() throws {
        base = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        url = base.appendingPathComponent("Notas")
        try manager.createDirectory(at: url, withIntermediateDirectories: true)
        folder = try NoteFolder(url)
    }

    override func tearDownWithError() throws {
        if let base { try manager.removeItem(at: base) }
    }

    func testUnsupportedNamesDoNotHideValidNotes() throws {
        for name in ["Sol.md", "A:B.md", "C\\D.md", "A\u{2028}B.md", "Outra\nLinha.md"] {
            try text.write(to: url.appendingPathComponent(name))
        }
        XCTAssertEqual(try folder.list().map(\.caminho), ["Sol.md"])
    }

    func testNeverEntersAnUnsupportedDirectory() throws {
        let blocked = url.appendingPathComponent("Pasta:externa")
        try manager.createDirectory(at: blocked, withIntermediateDirectories: false)
        try text.write(to: url.appendingPathComponent("Sol.md"))
        XCTAssertEqual(chmod(blocked.path, 0), 0)
        defer { _ = chmod(blocked.path, 0o700) }
        XCTAssertEqual(try folder.list().map(\.caminho), ["Sol.md"])
    }

    func testCreateEditMoveRestoreAndDelete() throws {
        let path = "Dia/Maré.md"
        let original = try folder.write(path, data: text, expected: nil)
        let changed = Date(timeIntervalSince1970: 1_700_000_000.125)
        try manager.setAttributes([.modificationDate: changed], ofItemAtPath: url.appendingPathComponent(path).path)
        XCTAssertEqual(try folder.list(), [NoteInfo(caminho: path, bytes: text.count, soma: original,
                                                    modificado: 1_700_000_000_125)])
        XCTAssertEqual(try folder.read(path).block, text)
        let second = try folder.write(path, data: Data(), expected: original)
        XCTAssertNotEqual(second, original)
        XCTAssertEqual(try folder.read(path).block, Data())
        let destination = ".excluidas/Maré.md"
        XCTAssertThrowsError(try folder.delete(path, expected: second))
        try folder.move(path, to: destination, expected: second)
        XCTAssertEqual(try folder.list().map(\.caminho), [destination])
        try folder.move(destination, to: path, expected: second)
        try folder.move(path, to: destination, expected: second)
        XCTAssertThrowsError(try folder.delete(destination, expected: original))
        try folder.delete(destination, expected: second)
        XCTAssertTrue(try folder.list().isEmpty)
    }

    func testChangedOrRemovedOutsideNeverGetsReplaced() throws {
        let hash = try folder.write("A.md", data: text, expected: nil)
        let original = try folder.inventory()
        let newer = Data("Texto de fora".utf8)
        let file = url.appendingPathComponent("A.md")
        try newer.write(to: file, options: .atomic)
        XCTAssertNotEqual(try folder.inventory(), original)
        for expected in [hash, nil] {
            XCTAssertThrowsError(try folder.write("A.md", data: text, expected: expected)) {
                XCTAssertEqual($0 as? NoteError, .changed)
            }
        }
        XCTAssertThrowsError(try folder.move("A.md", to: "B.md", expected: hash))
        let other = try folder.write("B.md", data: text, expected: nil)
        XCTAssertThrowsError(try folder.move("B.md", to: "A.md", expected: other))
        XCTAssertEqual(try Data(contentsOf: file), newer)
        try manager.removeItem(at: file)
        XCTAssertThrowsError(try folder.write("A.md", data: text, expected: hash))
        XCTAssertFalse(manager.fileExists(atPath: file.path))
    }

    func testOnlyRelativeMarkdownWithoutAliases() throws {
        let outside = base.appendingPathComponent("Fora.md")
        try text.write(to: outside)
        try manager.createSymbolicLink(at: url.appendingPathComponent("Atalho"), withDestinationURL: base)
        try manager.createSymbolicLink(at: url.appendingPathComponent("Link.md"), withDestinationURL: outside)
        try manager.createSymbolicLink(at: url.appendingPathComponent(".excluidas"), withDestinationURL: base)
        try manager.linkItem(at: outside, to: url.appendingPathComponent("Ligado.md"))
        let hash = try folder.write("A.md", data: text, expected: nil)
        for path in ["../Fora.md", "C/../Fora.md", "C//Fora.md", "./A.md", "A.md/", outside.path,
                     "Atalho/Fora.md", "Link.md", "Ligado.md", ".excluidas/Fora.md", "A.txt",
                     ".obsidian/B.md", "A.md\0B.md", "C\\A.md", ".x.md", ""] {
            XCTAssertThrowsError(try folder.read(path))
            XCTAssertThrowsError(try folder.write(path, data: Data(), expected: hash))
            XCTAssertThrowsError(try folder.write(path, data: Data(), expected: nil))
            XCTAssertThrowsError(try folder.move("A.md", to: path, expected: hash))
            XCTAssertThrowsError(try folder.delete(path, expected: hash))
        }
        XCTAssertEqual(try folder.list().map(\.caminho), ["A.md"])
        XCTAssertEqual(try Data(contentsOf: outside), text)
        XCTAssertEqual(try folder.read("A.md").block, text)
    }

    func testMovedOrReplacedFolderIsNotEmpty() throws {
        let hash = try folder.write("A.md", data: text, expected: nil)
        try manager.moveItem(at: url, to: base.appendingPathComponent("Movida"))
        XCTAssertThrowsError(try folder.list()) { XCTAssertEqual($0 as? NoteError, .folder) }
        XCTAssertThrowsError(try folder.write("A.md", data: text, expected: hash))
        XCTAssertFalse(manager.fileExists(atPath: url.path))
        try manager.createDirectory(at: url, withIntermediateDirectories: false)
        XCTAssertThrowsError(try folder.list()) { XCTAssertEqual($0 as? NoteError, .folder) }
        XCTAssertThrowsError(try folder.write("B.md", data: text, expected: nil))
    }

    func testExistingNestedNotesAndReadOnlyOverLimit() throws {
        let path = "Pai/Filho/Grande.MD"
        let file = url.appendingPathComponent(path)
        let bytes = Data(repeating: 97, count: NoteFolder.limit + 1)
        try manager.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try bytes.write(to: file)
        try text.write(to: url.appendingPathComponent("Ignorada.txt"))
        let hidden = url.appendingPathComponent(".obsidian")
        try manager.createDirectory(at: hidden, withIntermediateDirectories: false)
        try text.write(to: hidden.appendingPathComponent("Ignorada.md"))
        let info = try XCTUnwrap(folder.list().first)
        XCTAssertEqual(info.caminho, path)
        XCTAssertEqual(info.bytes, bytes.count)
        let first = try folder.read(path)
        let last = try folder.read(path, offset: first.block.count)
        XCTAssertEqual(first.block + last.block, bytes)
        XCTAssertEqual(last.hash, info.soma)
        XCTAssertThrowsError(try folder.write(path, data: text, expected: info.soma)) {
            XCTAssertEqual($0 as? NoteError, .readOnly)
        }
        XCTAssertThrowsError(try folder.write("Outra.md", data: bytes, expected: nil))
        XCTAssertEqual(try Data(contentsOf: file), bytes)
        XCTAssertEqual(try folder.list().count, 1)
    }

    func testFoldersIncludeEmptyAndNestedAndMoveAllContents() throws {
        try folder.createFolder("Vazia")
        try folder.createFolder("Pai")
        let parent = url.appendingPathComponent("Pai")
        let attachment = Data([1, 2, 3])
        for path in ["Pai/Filho", ".excluidas/Antiga", ".obsidian", "Pai/.oculta", "In:válida"] {
            try manager.createDirectory(at: url.appendingPathComponent(path), withIntermediateDirectories: true)
        }
        try attachment.write(to: parent.appendingPathComponent("Foto.png"))
        _ = try folder.write("Pai/Filho/A.md", data: text, expected: nil)
        XCTAssertEqual(try folder.inventory().folders, ["Pai", "Pai/Filho", "Vazia"])
        XCTAssertThrowsError(try folder.createFolder("Pai")) { XCTAssertEqual($0 as? NoteError, .changed) }
        XCTAssertThrowsError(try folder.renameFolder("Pai", to: "Vazia")) {
            XCTAssertEqual($0 as? NoteError, .changed)
        }
        try folder.renameFolder("Pai", to: "Novo")
        XCTAssertEqual(try folder.read("Novo/Filho/A.md").block, text)
        XCTAssertEqual(try Data(contentsOf: url.appendingPathComponent("Novo/Foto.png")), attachment)
        XCTAssertTrue(manager.fileExists(atPath: url.appendingPathComponent("Novo/.oculta").path))
        try folder.removeFolder("Vazia")
        XCTAssertEqual(try folder.inventory().folders, ["Novo", "Novo/Filho"])
    }

    func testRemovalChecksEvenHiddenAndUnsupportedEntriesBeforeRemovingFinderMetadata() throws {
        try folder.createFolder("Dia")
        let directory = url.appendingPathComponent("Dia")
        let metadata = directory.appendingPathComponent(".DS_Store")
        try text.write(to: metadata)
        for name in ["Anexo.jpg", "A.md", ".ignorado", "A:B.md", ".DS_Store2"] {
            let obstacle = directory.appendingPathComponent(name)
            try text.write(to: obstacle)
            XCTAssertThrowsError(try folder.removeFolder("Dia")) { XCTAssertEqual($0 as? NoteError, .invalid) }
            XCTAssertEqual(try Data(contentsOf: obstacle), text)
            XCTAssertEqual(try Data(contentsOf: metadata), text)
            try manager.removeItem(at: obstacle)
        }
        try folder.removeFolder("Dia")
        XCTAssertFalse(manager.fileExists(atPath: directory.path))
    }

    func testFolderActionsAndExternalOpenNeverFollowLinksOrAcceptEscapes() throws {
        try folder.createFolder("Dia")
        try text.write(to: base.appendingPathComponent("Fora.md"))
        try manager.createSymbolicLink(at: url.appendingPathComponent("Link"), withDestinationURL: base)
        try manager.createSymbolicLink(at: url.appendingPathComponent("B.md"),
                                       withDestinationURL: base.appendingPathComponent("Fora.md"))
        for name in ["../Fora", ".", "..", "/tmp", ".excluidas", "C:D", "A\\B", "", "A/B", "A\0B"] {
            XCTAssertThrowsError(try folder.createFolder(name))
            XCTAssertThrowsError(try folder.renameFolder("Dia", to: name))
        }
        for path in ["Link", "Link/Fora", "../Fora", ".excluidas", "/tmp", ".oculta"] {
            XCTAssertThrowsError(try folder.removeFolder(path))
            XCTAssertThrowsError(try folder.renameFolder(path, to: "Outra"))
        }
        XCTAssertEqual(try folder.inventory().folders, ["Dia"])
        for path in ["Link/Fora.md", "../Fora.md", "B.md", "Dia/A.txt", "Ausente.md", "/A.md"] {
            XCTAssertThrowsError(try folder.openOutside(path) { _ in XCTFail("Não pode sair"); return true })
        }
        let path = "Dia/A #100%.md"
        _ = try folder.write(path, data: text, expected: nil)
        var opened: URL?
        try folder.openOutside(path) { opened = $0; return true }
        XCTAssertEqual(opened?.path, url.appendingPathComponent(path).path)
        XCTAssertThrowsError(try folder.openOutside(path) { _ in false }) {
            XCTAssertEqual($0 as? NoteError, .io)
        }
        XCTAssertEqual(try Data(contentsOf: base.appendingPathComponent("Fora.md")), text)
    }

    func testKillHalfwayThroughWritingASibling() throws {
        guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true"
        else { throw XCTSkip("Somente no Mac descartável.") }
        let source = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        let main = base.appendingPathComponent("main.swift")
        try """
        import Foundation
        let folder = try NoteFolder(URL(fileURLWithPath: CommandLine.arguments[1]))
        let path = CommandLine.arguments[2]
        let hash = try? folder.read(path).hash
        _ = try folder.write(path, data: Data(repeating: 98, count: NoteFolder.limit), expected: hash)
        """.write(to: main, atomically: false, encoding: .utf8)
        let executable = base.appendingPathComponent("Interromper")
        let build = Process()
        build.executableURL = URL(fileURLWithPath: "/usr/bin/swiftc")
        build.arguments = ["-DINTERRUPT_NOTE", source.appendingPathComponent("NoteFiles/Path.swift").path,
                           source.appendingPathComponent("NoteFiles/Markdown.swift").path, main.path,
                           "-o", executable.path]
        try build.run()
        build.waitUntilExit()
        XCTAssertEqual(build.terminationStatus, 0)
        let original = try folder.write("Antes.md", data: text, expected: nil)
        let before = try folder.list()
        for name in ["Antes.md", "Nova.md"] {
            let child = Process()
            child.executableURL = executable
            child.arguments = [url.path, name]
            try child.run()
            child.waitUntilExit()
            XCTAssertEqual(child.terminationReason, .uncaughtSignal)
            XCTAssertEqual(child.terminationStatus, SIGKILL)
        }
        let reopened = try NoteFolder(url)
        XCTAssertEqual(try reopened.list(), before)
        XCTAssertEqual(try reopened.read("Antes.md").block, text)
        _ = try reopened.write("Antes.md", data: Data(), expected: original)
        _ = try reopened.write("Nova.md", data: text, expected: nil)
    }
}
