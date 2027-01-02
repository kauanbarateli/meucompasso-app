import AppKit
import ShellKit

@MainActor
final class FolderAccess {
    struct Selection: Codable {
        let bookmark: Data
        let path: String
        let identity: FileIdentity
        // Opcional também para ler a escolha feita pela versão anterior.
        let volumeUUID: UUID?

        func matches(path: String, identity: FileIdentity, volumeUUID: UUID?) -> Bool {
            guard self.path == path, self.identity.inode == identity.inode,
                  self.identity.birth == identity.birth,
                  self.identity.fraction == identity.fraction else { return false }
            // st_dev identifica uma montagem, não o mesmo disco depois de ejetado.
            // Sem UUID salvo, só renovar se a identidade antiga ainda conferir.
            if let saved = self.volumeUUID { return saved == volumeUUID }
            return self.identity.volume == identity.volume
        }
    }

    nonisolated static func volumeID(at url: URL) -> UUID? {
        // O URL do marcador pode ter valores em cache de outra montagem.
        let fresh = URL(fileURLWithPath: url.path, isDirectory: true)
        guard let value = try? fresh.resourceValues(forKeys: [.volumeUUIDStringKey]).volumeUUIDString,
              let id = UUID(uuidString: value), id.uuidString != "00000000-0000-0000-0000-000000000000"
        else { return nil }
        return id
    }

    #if PROVA_LOCAL
    // Apenas o binário de ensaio recebe uma pasta sintética pelo evento de abertura.
    static var proofFolder: URL?
    #endif

    private let metadata: URL
    private let suggestion: String
    private var active: (folder: NoteFolder, volumeUUID: UUID?)?

    init(base: URL, suggestion: String) {
        metadata = base.appendingPathComponent("notes-folder.json")
        self.suggestion = suggestion
    }

    private func persist(_ folder: NoteFolder, volumeUUID: UUID?) throws {
        let data = try folder.url.bookmarkData(options: .withSecurityScope,
                                                includingResourceValuesForKeys: nil, relativeTo: nil)
        let selection = Selection(bookmark: data, path: folder.url.standardizedFileURL.path,
                                  identity: folder.identity, volumeUUID: volumeUUID)
        _ = try folder.root()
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
            try persist(folder, volumeUUID: Self.volumeID(at: url))
            active?.folder.url.stopAccessingSecurityScopedResource()
            active = nil
            _ = try current()
        } catch { throw NoteError.folder }
    }

    func current() throws -> NoteFolder {
        if let active {
            if (try? active.folder.root()) != nil,
               Self.volumeID(at: active.folder.url) == active.volumeUUID {
                return active.folder
            }
            // O descritor de uma montagem anterior nunca autoriza acesso à nova.
            active.folder.url.stopAccessingSecurityScopedResource()
            self.active = nil
        }
        guard let bytes = try? Data(contentsOf: metadata),
              let selection = try? JSONDecoder().decode(Selection.self, from: bytes)
        else { throw NoteError.folder }
        var stale = false
        var options: URL.BookmarkResolutionOptions = [.withSecurityScope, .withoutUI, .withoutMounting]
        #if PROVA_LOCAL
        if Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
           CommandLine.arguments.dropFirst().first?.hasPrefix("backupUI") == true {
            options.remove(.withSecurityScope)
        }
        #endif
        guard let url = try? URL(resolvingBookmarkData: selection.bookmark,
                                 options: options,
                                 relativeTo: nil, bookmarkDataIsStale: &stale),
              !options.contains(.withSecurityScope) || url.startAccessingSecurityScopedResource() else { throw NoteError.folder }
        do {
            let folder = try NoteFolder(url)
            let volumeUUID = Self.volumeID(at: url)
            guard selection.matches(path: url.standardizedFileURL.path, identity: folder.identity,
                                    volumeUUID: volumeUUID) else { throw NoteError.folder }
            _ = try folder.root()
            if stale || selection.volumeUUID != volumeUUID || selection.identity.volume != folder.identity.volume {
                try persist(folder, volumeUUID: volumeUUID)
            }
            active = (folder, volumeUUID)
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

extension FolderAccess {
    func hasSelection() throws -> Bool {
        var info = stat()
        if lstat(metadata.path, &info) == 0 { return true }
        guard errno == ENOENT, active == nil else { throw NoteError.folder }
        return false
    }
}

// O marcador é criado enquanto a autorização do painel ainda está ativa.
// Resolva-o agora para não trocar de banco com uma pasta que não reabre.
package enum RestoredNotes {
    package static func selection(_ url: URL, scoped: Bool) throws -> Data {
        let folder = try NoteFolder(url)
        let bookmark = try url.bookmarkData(options: scoped ? .withSecurityScope : [],
                                            includingResourceValuesForKeys: nil, relativeTo: nil)
        let selection = FolderAccess.Selection(bookmark: bookmark, path: url.standardizedFileURL.path,
                                               identity: folder.identity, volumeUUID: FolderAccess.volumeID(at: url))
        var stale = false
        let options: URL.BookmarkResolutionOptions = scoped
            ? [.withoutMounting, .withoutUI, .withSecurityScope] : [.withoutMounting, .withoutUI]
        let resolved = try URL(resolvingBookmarkData: bookmark, options: options, relativeTo: nil,
                               bookmarkDataIsStale: &stale)
        if scoped && !resolved.startAccessingSecurityScopedResource() { throw NoteError.folder }
        defer { if scoped { resolved.stopAccessingSecurityScopedResource() } }
        let reopened = try NoteFolder(resolved)
        guard !stale, selection.matches(path: resolved.standardizedFileURL.path, identity: reopened.identity,
                                        volumeUUID: FolderAccess.volumeID(at: resolved)) else { throw NoteError.folder }
        return try JSONEncoder().encode(selection)
    }
}
