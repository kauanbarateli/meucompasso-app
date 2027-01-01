import AppKit
import ShellKit

@MainActor
final class FolderAccess {
    private struct Selection: Codable {
        let bookmark: Data
        let path: String
        let identity: FileIdentity
    }

    #if PROVA_LOCAL
    // Apenas o binário de ensaio recebe uma pasta sintética pelo evento de abertura.
    static var proofFolder: URL?
    #endif

    private let metadata: URL
    private let suggestion: String
    private var active: NoteFolder?

    init(base: URL, suggestion: String) {
        metadata = base.appendingPathComponent("notes-folder.json")
        self.suggestion = suggestion
    }

    private func persist(_ folder: NoteFolder) throws {
        let data = try folder.url.bookmarkData(options: .withSecurityScope,
                                                includingResourceValuesForKeys: nil, relativeTo: nil)
        let selection = Selection(bookmark: data, path: folder.url.standardizedFileURL.path,
                                  identity: folder.identity)
        try FileManager.default.createDirectory(at: metadata.deletingLastPathComponent(),
                                                withIntermediateDirectories: true)
        try JSONEncoder().encode(selection).write(to: metadata, options: .atomic)
    }

    func choose(window: NSWindow) async throws -> Bool {
        #if PROVA_LOCAL
        if CommandLine.arguments.dropFirst().first == "notes1" {
            guard let folder = Self.proofFolder else { throw NoteError.folder }
            Self.proofFolder = nil
            try select(folder)
            return true
        }
        #endif
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.resolvesAliases = false
        panel.prompt = "Usar esta pasta"
        panel.message = "Escolha uma pasta só para notas ou crie “\(suggestion)”. Os arquivos .md ficam sem criptografia e podem ser lidos por outros apps com acesso à pasta."
        guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return false }
        try select(url)
        return true
    }

    private func select(_ url: URL) throws {
        let scope = url.startAccessingSecurityScopedResource()
        defer { if scope { url.stopAccessingSecurityScopedResource() } }
        do {
            let folder = try NoteFolder(url)
            let dir = try folder.root()
            guard faccessat(dir.descriptor, ".", R_OK | W_OK | X_OK, 0) == 0 else { throw NoteError.folder }
            try persist(folder)
            active?.url.stopAccessingSecurityScopedResource()
            active = nil
            _ = try current()
        } catch { throw NoteError.folder }
    }

    func current() throws -> NoteFolder {
        if let active {
            _ = try active.root()
            return active
        }
        guard let bytes = try? Data(contentsOf: metadata),
              let selection = try? JSONDecoder().decode(Selection.self, from: bytes)
        else { throw NoteError.folder }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: selection.bookmark,
                                 options: [.withSecurityScope, .withoutUI, .withoutMounting],
                                 relativeTo: nil, bookmarkDataIsStale: &stale),
              url.startAccessingSecurityScopedResource() else { throw NoteError.folder }
        do {
            let folder = try NoteFolder(url)
            guard selection.identity == folder.identity,
                  selection.path == url.standardizedFileURL.path else { throw NoteError.folder }
            if stale { try persist(folder) }
            active = folder
            return folder
        } catch {
            url.stopAccessingSecurityScopedResource()
            throw NoteError.folder
        }
    }

    func status() throws -> ResultadoDoServico {
        if let folder = try? current() {
            return try response(["estado": "disponivel", "nome": folder.url.lastPathComponent, "interna": false])
        }
        var info = stat()
        let absent = lstat(metadata.path, &info) != 0 && errno == ENOENT
        return try response(["estado": absent ? "sem_pasta" : "ausente", "nome": NSNull(), "interna": false])
    }
}
