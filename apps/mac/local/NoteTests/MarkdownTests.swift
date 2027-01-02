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
        let interrupted = try manager.contentsOfDirectory(atPath: url.path).filter(NotePath.isStaging)
        XCTAssertEqual(interrupted.count, 2)
        let half = Data(repeating: 98, count: NoteFolder.limit / 2)
        for file in interrupted {
            XCTAssertEqual(try Data(contentsOf: url.appendingPathComponent(file)), half)
        }
        let reopened = try NoteFolder(url)
        XCTAssertEqual(try reopened.list(), before)
        XCTAssertEqual(try reopened.read("Antes.md").block, text)
        let pieces = try manager.contentsOfDirectory(atPath: url.path).filter { $0.hasSuffix(".txt") }
        XCTAssertEqual(pieces.count, 2)
        for piece in pieces {
            XCTAssertEqual(try Data(contentsOf: url.appendingPathComponent(piece)), half)
        }
        _ = try reopened.write("Antes.md", data: Data(), expected: original)
        _ = try reopened.write("Nova.md", data: text, expected: nil)
    }
}

extension MarkdownTests {
    private func assertReadOnly<T>(_ action: @autoclosure () throws -> T,
                                   file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try action(), file: file, line: line) {
            XCTAssertEqual(($0 as? NoteError)?.rawValue, "somente_leitura", file: file, line: line)
        }
    }

    func testFinderLockRejectsFourSavesMoveAndDeleteBeforeStaging() throws {
        let active = "Travada.md"
        let trashed = ".excluidas/Travada.md"
        let hash = try folder.write(active, data: text, expected: nil)
        _ = try folder.write(trashed, data: text, expected: nil)
        let files = [active, trashed].map { url.appendingPathComponent($0) }
        defer { for file in files { _ = chflags(file.path, 0) } }
        for file in files {
            XCTAssertEqual(chflags(file.path, UInt32(UF_IMMUTABLE)), 0)
            // Até criar e retirar um temporário mudaria a data da pasta.
            try manager.setAttributes([.modificationDate: Date(timeIntervalSince1970: 2_000_000_000)],
                                      ofItemAtPath: file.deletingLastPathComponent().path)
        }
        let before = try folder.inventory()
        for _ in 0..<4 {
            assertReadOnly(try folder.write(active, data: Data("Depois".utf8), expected: hash))
        }
        assertReadOnly(try folder.write(active, data: Data(), expected: nil))
        assertReadOnly(try folder.move(active, to: ".excluidas/Nova/A.md", expected: hash))
        assertReadOnly(try folder.move(trashed, to: "Recuperada.md", expected: hash))
        assertReadOnly(try folder.delete(trashed, expected: hash))
        XCTAssertEqual(try folder.inventory(), before)
        for file in files {
            XCTAssertEqual(try Data(contentsOf: file), text)
            var info = stat()
            XCTAssertEqual(lstat(file.path, &info), 0)
            XCTAssertNotEqual(info.st_flags & UInt32(UF_IMMUTABLE), 0)
            XCTAssertEqual(lstat(file.deletingLastPathComponent().path, &info), 0)
            XCTAssertEqual(info.st_mtimespec.tv_sec, 2_000_000_000)
        }
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.path).sorted(), [".excluidas", active])
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.appendingPathComponent(".excluidas").path), [active])
    }

    func testSystemLockUsesTheSameRefusalWithoutPrivilegedChanges() {
        var info = stat()
        info.st_flags = UInt32(SF_IMMUTABLE | UF_HIDDEN)
        assertReadOnly(try requireMutable(info))
    }

    func testFinderLockBetweenStatAndCopyDoesNotReachTemporary() throws {
        let name = "Agora.md"
        let file = url.appendingPathComponent(name)
        let hash = try folder.write(name, data: text, expected: nil)
        defer { _ = chflags(file.path, 0) }
        var copied = false
        assertReadOnly(try folder.write(name, data: Data("Edição".utf8), expected: hash) { source, output, flags in
            XCTAssertEqual(chflags(file.path, UInt32(UF_IMMUTABLE)), 0)
            XCTAssertEqual(flags & copyfile_flags_t(COPYFILE_STAT), 0)
            let status = fcopyfile(source, output, nil, flags)
            XCTAssertEqual(status, 0)
            var info = stat()
            XCTAssertEqual(fstat(output, &info), 0)
            XCTAssertEqual(info.st_flags & UInt32(UF_IMMUTABLE | SF_IMMUTABLE), 0)
            copied = true
            return status
        })
        XCTAssertTrue(copied)
        XCTAssertEqual(try folder.read(name).block, text)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.path), [name])
        var info = stat()
        XCTAssertEqual(lstat(file.path, &info), 0)
        XCTAssertNotEqual(info.st_flags & UInt32(UF_IMMUTABLE), 0)
        XCTAssertEqual(chflags(file.path, 0), 0)
        _ = try folder.write(name, data: Data("Edição".utf8), expected: hash)
        XCTAssertEqual(try folder.read(name).block, Data("Edição".utf8))
    }

    func testReadOnlyParentRefusesWritesMovesInBothDirectionsAndDeletion() throws {
        let name = ".excluidas/Protegida/A.md"
        let locked = url.appendingPathComponent(".excluidas/Protegida")
        let hash = try folder.write(name, data: text, expected: nil)
        _ = try folder.write("B.md", data: text, expected: nil)
        XCTAssertEqual(chmod(locked.path, 0o555), 0)
        defer { _ = chmod(locked.path, 0o700) }
        assertReadOnly(try folder.write(name, data: Data(), expected: hash))
        assertReadOnly(try folder.write(".excluidas/Protegida/C.md", data: text, expected: nil))
        assertReadOnly(try folder.move(name, to: "A.md", expected: hash))
        assertReadOnly(try folder.move("B.md", to: ".excluidas/Protegida/B.md", expected: hash))
        assertReadOnly(try folder.move("B.md", to: ".excluidas/Protegida/Nova/B.md", expected: hash))
        assertReadOnly(try folder.delete(name, expected: hash))
        XCTAssertEqual(try folder.read(name).block, text)
        XCTAssertEqual(try folder.read("B.md").block, text)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: locked.path), ["A.md"])
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.path).sorted(), [".excluidas", "B.md"])
    }

    func testReadOnlyRootStillListsAndRejectsNotebookChanges() throws {
        try folder.createFolder("Antes")
        XCTAssertEqual(chmod(url.path, 0o555), 0)
        defer { _ = chmod(url.path, 0o700) }
        assertReadOnly(try folder.createFolder("Nova"))
        assertReadOnly(try folder.renameFolder("Antes", to: "Depois"))
        assertReadOnly(try folder.removeFolder("Antes"))
        assertReadOnly(try folder.write("Nota.md", data: text, expected: nil))
        XCTAssertEqual(try folder.inventory().folders, ["Antes"])
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.path), ["Antes"])
    }

    func testPermissionFailuresAfterCreationCleanUpAndKeepOtherErrorsDistinct() throws {
        let name = "Antes.md"
        let hash = try folder.write(name, data: text, expected: nil)
        for code in [EPERM, EACCES, EROFS, ENOSPC] {
            let expected: NoteError = code == ENOSPC ? .io : .readOnly
            var reachedCopy = false
            XCTAssertThrowsError(try folder.write(name, data: Data(), expected: hash) { _, _, _ in
                reachedCopy = true
                errno = code
                return -1
            }) { XCTAssertEqual($0 as? NoteError, expected) }
            XCTAssertTrue(reachedCopy)
            XCTAssertEqual(try folder.read(name).block, text)
            XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.path), [name])
            let cause = NSError(domain: NSPOSIXErrorDomain, code: Int(code))
            let wrapped = CocoaError(.fileWriteUnknown, userInfo: [NSUnderlyingErrorKey: cause])
            XCTAssertEqual(NoteError.handle(cause), expected)
            XCTAssertEqual(NoteError.handle(wrapped), expected)
        }
        XCTAssertEqual(NoteError.handle(CocoaError(.fileWriteNoPermission)), .readOnly)
        XCTAssertEqual(NoteError.handle(CocoaError(.fileWriteVolumeReadOnly)), .readOnly)
    }

    func testNoteFromAnotherGroupIsStillSaved() throws {
        try saveFromAnotherGroup(mode: 0o644, expected: 0o644)
    }

    func testNoteFromAnotherGroupDoesNotGiveReadAccessToTheNewGroup() throws {
        try saveFromAnotherGroup(mode: 0o640, expected: 0o600)
    }

    private func saveFromAnotherGroup(mode: mode_t, expected: mode_t) throws {
        // O que nasce em /private/tmp leva o grupo do sistema, e mover não o troca.
        let source = "/private/tmp/nota-" + UUID().uuidString
        XCTAssertTrue(manager.createFile(atPath: source, contents: text))
        let name = "Vinda.md"
        let path = url.appendingPathComponent(name).path
        let moved = rename(source, path) == 0
        if !moved { unlink(source) }
        try XCTSkipUnless(moved, "Outro volume")
        var info = stat()
        XCTAssertEqual(lstat(path, &info), 0)
        let group = info.st_gid
        // Repetir o grupo que o arquivo já tem nunca é recusado; num arquivo novo da pasta, é.
        let probe = url.appendingPathComponent("grupo").path
        XCTAssertTrue(manager.createFile(atPath: probe, contents: nil))
        let member = chown(probe, getuid(), group) == 0
        unlink(probe)
        try XCTSkipIf(member, "Quem testa é desse grupo")
        XCTAssertEqual(chmod(path, mode), 0)
        let hash = try folder.read(name).hash
        _ = try folder.write(name, data: Data("Novo".utf8), expected: hash)
        XCTAssertEqual(try folder.read(name).block, Data("Novo".utf8))
        XCTAssertEqual(lstat(path, &info), 0)
        XCTAssertEqual(info.st_mode & 0o777, expected)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: url.path), [name])
    }

    func testDifferentGroupCannotGrantExtraPermissionsOrChangeOwner() throws {
        var info = stat()
        info.st_uid = getuid()
        for (before, after) in [(0o644, 0o644), (0o640, 0o600), (0o664, 0o644), (0o604, 0o604)] {
            info.st_mode = mode_t(before)
            XCTAssertEqual(try NoteFolder.modeForNewGroup(info, owner: getuid()), mode_t(after))
        }
        assertReadOnly(try NoteFolder.modeForNewGroup(info, owner: getuid() ^ 1))
    }

    func testMode0444AloneStillAllowsReplacementAndKeepsMode() throws {
        let name = "Modo.md"
        let path = url.appendingPathComponent(name).path
        let hash = try folder.write(name, data: text, expected: nil)
        XCTAssertEqual(chmod(path, 0o444), 0)
        let newText = Data("Novo".utf8)
        let next = try folder.write(name, data: newText, expected: hash)
        var info = stat()
        XCTAssertEqual(lstat(path, &info), 0)
        XCTAssertEqual(info.st_mode & 0o777, 0o444)
        XCTAssertEqual(try folder.read(name).block, newText)
        try folder.move(name, to: ".excluidas/Modo.md", expected: next)
        try folder.delete(".excluidas/Modo.md", expected: next)
        XCTAssertTrue(try folder.list().isEmpty)
    }
}

extension MarkdownTests {
    func testInterruptedAndCompleteStagingWithoutExtendedAttributes() throws {
        try folder.createFolder("Rota")
        let dir = url.appendingPathComponent("Rota")
        let full = NoteFolder.savingName(size: text.count)
        let piece = NoteFolder.savingName(size: NoteFolder.limit)
        for name in [full, piece] {
            XCTAssertTrue(NotePath.isStaging(name))
            try text.write(to: dir.appendingPathComponent(name))
        }
        let paths = try folder.list()
        XCTAssertEqual(paths.count, 1)
        let path = try XCTUnwrap(paths.first).caminho
        XCTAssertTrue(path.hasPrefix("Rota/"))
        XCTAssertEqual(try folder.read(path).block, text)
        let fragments = try manager.contentsOfDirectory(atPath: url.path).filter { $0.hasSuffix(".txt") }
        XCTAssertEqual(fragments.count, 1)
        XCTAssertEqual(try Data(contentsOf: url.appendingPathComponent(XCTUnwrap(fragments.first))), text)
        try folder.move(path, to: ".excluidas/Rota/A.md", expected: folder.read(path).hash)
        try folder.removeFolder("Rota")
    }

    func testRecoveredWritesKeepUniqueBytesAndReleaseTheNotebook() throws {
        let saved = Data("Começo e fim".utf8)
        let partial = Data("Começo".utf8)
        _ = try folder.write("Dia/Plano.md", data: saved, expected: nil)
        let notebook = url.appendingPathComponent("Dia")
        for bytes in [saved, partial, text] {
            try bytes.write(to: notebook.appendingPathComponent(".saving-" + UUID().uuidString))
        }
        let reopened = try NoteFolder(url)
        let paths = try reopened.list().map(\.caminho)
        XCTAssertEqual(paths.count, 3)
        XCTAssertTrue(paths.allSatisfy { $0.hasPrefix("Dia/") })
        XCTAssertEqual(Set(try paths.map { try reopened.read($0).block }), [saved, partial, text])
        XCTAssertEqual(try reopened.list().map(\.caminho), paths)
        for path in paths {
            try reopened.move(path, to: ".excluidas/" + path, expected: reopened.read(path).hash)
        }
        try reopened.removeFolder("Dia")
        XCTAssertFalse(manager.fileExists(atPath: notebook.path))
    }

    func testInterruptedDeletesReturnToTrashAndNeverOverwrite() throws {
        let uuid = UUID().uuidString
        for path in [".excluidas/Dia", "Dia"] {
            let dir = url.appendingPathComponent(path)
            try manager.createDirectory(at: dir, withIntermediateDirectories: true)
            try text.write(to: dir.appendingPathComponent(".deleting-" + uuid))
        }
        let paths = try folder.list().map(\.caminho)
        XCTAssertEqual(paths.count, 2)
        for path in paths {
            XCTAssertTrue(path.hasPrefix(".excluidas/"))
            XCTAssertEqual(try folder.read(path).block, text)
        }
        try folder.removeFolder("Dia")
    }

    func testDirectRemovalRescuesLeftoversEvenWithoutAnEarlierList() throws {
        try folder.createFolder("Caixa")
        let dir = url.appendingPathComponent("Caixa")
        for prefix in [".saving-", ".deleting-"] {
            try text.write(to: dir.appendingPathComponent(prefix + UUID().uuidString))
        }
        try folder.removeFolder("Caixa")
        let paths = try folder.list().map(\.caminho)
        XCTAssertEqual(paths.filter { $0.hasPrefix(".excluidas/") }.count, 1)
        XCTAssertEqual(paths.filter { !$0.contains("/") }.count, 1)
        for path in paths { XCTAssertEqual(try folder.read(path).block, text) }
    }

    func testLiveSavingFileWaitsAndBlockedTrashCannotEscape() throws {
        let pending = url.appendingPathComponent(".saving-" + UUID().uuidString.lowercased())
        try text.write(to: pending)
        let writer = try FileHandle(forUpdating: pending)
        XCTAssertEqual(flock(writer.fileDescriptor, LOCK_EX | LOCK_NB), 0)
        XCTAssertTrue(try folder.list().isEmpty)
        XCTAssertEqual(try Data(contentsOf: pending), text)
        try writer.close()
        let deletion = url.appendingPathComponent(".deleting-" + UUID().uuidString)
        try text.write(to: deletion)
        try manager.createSymbolicLink(at: url.appendingPathComponent(".excluidas"), withDestinationURL: base)
        let paths = try folder.list()
        XCTAssertEqual(paths.count, 1)
        XCTAssertEqual(try folder.read(XCTUnwrap(paths.first).caminho).block, text)
        XCTAssertEqual(try Data(contentsOf: deletion), text)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: base.path), ["Notas"])
    }

    func testLookalikesAndLinksAreNotRecoveredOrRemoved() throws {
        try folder.createFolder("Dia")
        let dir = url.appendingPathComponent("Dia")
        let outside = base.appendingPathComponent("Fora")
        try text.write(to: outside)
        let id = UUID().uuidString
        for name in [".saving-", ".deleting-x", ".saving-" + id + ".bak", ".Saving-" + UUID().uuidString, ".deleting-" + id + " "] {
            try text.write(to: dir.appendingPathComponent(name))
        }
        try manager.createSymbolicLink(at: dir.appendingPathComponent(".saving-" + id), withDestinationURL: outside)
        try manager.linkItem(at: outside, to: dir.appendingPathComponent(".deleting-" + id))
        let before = try manager.contentsOfDirectory(atPath: dir.path).sorted()
        XCTAssertEqual(try folder.list(), [])
        XCTAssertThrowsError(try folder.removeFolder("Dia"))
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: dir.path).sorted(), before)
        XCTAssertEqual(try Data(contentsOf: outside), text)
    }
}
