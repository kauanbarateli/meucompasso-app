import CryptoKit
import DadosLocais
import Darwin
import Foundation

struct RestoreCounts: Equatable, Sendable {
    var rows = 0, tasks = 0, photos = 0, files = 0, folders = 0, markdown = 0
    var hasNotes = false
}

private final class ChosenArchive: Sendable {
    let file: FileHandle
    let url: URL
    let mark: NotesTree.Mark
    let grant: Bool

    init(_ url: URL, scoped: Bool) throws {
        let grant = scoped && url.startAccessingSecurityScopedResource()
        do {
            guard url.isFileURL else { throw BackupIssue.invalid }
            let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
            guard fd >= 0 else { throw BackupIssue.system(errno) }
            let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            let info = try Folder.details(file)
            guard info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 else { throw BackupIssue.invalid }
            self.url = url
            self.file = file
            self.grant = grant
            mark = NotesTree.Mark(info)
        } catch {
            if grant { url.stopAccessingSecurityScopedResource() }
            throw error
        }
    }

    deinit {
        try? file.close()
        if grant { url.stopAccessingSecurityScopedResource() }
    }

    func check() throws {
        var current = stat()
        guard lstat(url.path, &current) == 0, NotesTree.Mark(current) == mark,
              try NotesTree.Mark(Folder.details(file)) == mark else { throw BackupIssue.changed }
    }
}

/// A conferência mantém em memória apenas a linha atual, o índice e os resumos.
/// A segunda leitura entrega blocos só para diretórios que ainda não estão em uso.
private final class RestoreCatalog {
    var counts = RestoreCounts()
    var rows = [String: Data]()
    private var photos = Set<String>()
    private var references = Set<String>()
    private var names = Set<String>()
    private var directories: Set<Data> = [Data()]
    private var left: Int64 = 0
    private var row = Data()

    func accept(_ entry: BackupEntry, _ block: Data, insert: LocalRebuild.Insert,
                tree: RestoredTree?) throws {
        let first = left == 0
        if first { left = entry.bytes }
        left -= Int64(block.count)
        switch entry.kind {
        case .records, .local_photos:
            guard !counts.hasNotes, entry.bytes > 0, entry.bytes <= 16 * 1024 * 1024,
                  entry.name.utf8.count <= 4096 else { throw BackupIssue.invalid }
            row.append(block)
            guard left == 0 else { return }
            defer { row = Data() }
            let table = entry.kind.rawValue
            let id = entry.name
            let index = table + "/" + id
            guard rows[index] == nil else { throw BackupIssue.invalid }
            if entry.kind == .records {
                guard LocalRebuild.accepts(id, value: row) else { throw BackupIssue.invalid }
                if id != "marcos" && id != "revisao" { counts.rows += 1 }
                if id.hasPrefix("copia.tarefa~") { counts.tasks += 1 }
            } else if let uuid = UUID(uuidString: id), id == uuid.uuidString.lowercased() {
                photos.insert(id)
                counts.photos += 1
            } else {
                let parts = id.split(separator: ".", omittingEmptySubsequences: false)
                let slot = parts.count == 2 && ["project", "book"].contains(String(parts[0])) &&
                    UUID(uuidString: String(parts[1])) != nil
                let reference = String(decoding: row, as: UTF8.self)
                guard slot || id == "profile" || id == "panel",
                      UUID(uuidString: reference) != nil, references.insert(reference).inserted
                else { throw BackupIssue.invalid }
            }
            rows[index] = Data(SHA256.hash(data: row))
            try insert(table, id, row)
        case .notes:
            guard !counts.hasNotes else { throw BackupIssue.invalid }
            counts.hasNotes = true
        case .directory, .file:
            guard counts.hasNotes else { throw BackupIssue.invalid }
            if first {
                let path = Data(entry.name.utf8)
                let parent = path.lastIndex(of: 47).map { Data(path.prefix($0)) } ?? Data()
                let parts = path.split(separator: 47)
                guard directories.contains(parent), parts.count <= 129,
                      !entry.name.contains("\\"), names.insert(entry.name.lowercased()).inserted
                else { throw BackupIssue.invalid }
                if entry.kind == .directory {
                    guard parts.count <= 128 else { throw BackupIssue.invalid }
                    directories.insert(path)
                    counts.folders += 1
                } else {
                    counts.files += 1
                    if entry.name.lowercased().hasSuffix(".md") { counts.markdown += 1 }
                }
            }
            try tree?.write(entry, block, first: first, last: left == 0)
        }
    }

    func finish() throws {
        guard left == 0, references.isSubset(of: photos) else { throw BackupIssue.invalid }
    }
}

struct RestorePlan: Sendable {
    let token = UUID()
    let header: ArchiveHeader
    let counts: RestoreCounts
    let key: SymmetricKey
    private let archive: ChosenArchive
    private let digest: Data

    // A mesma conferência também condiciona a publicação de uma cópia nova.
    // Uma árvore que o leitor recusaria não pode aposentar uma cópia boa.
    static func inspect(_ file: FileHandle, id: UUID, key: SymmetricKey) throws
        -> (digest: Data, counts: RestoreCounts) {
        let check = RestoreCatalog()
        let digest = try ArchiveReader.verify(file, id: id, key: key) { entry, block in
            try check.accept(entry, block, insert: { _, _, _ in }, tree: nil)
        }
        try check.finish()
        return (digest, check.counts)
    }

    init(url: URL, code: String, scoped: Bool = true) throws {
        let key = try Recovery.parse(code)
        let source = try ChosenArchive(url, scoped: scoped)
        guard let bytes = try source.file.read(upToCount: 85), bytes.count == 85
        else { throw BackupIssue.truncated }
        let header = try ArchiveHeader(bytes)
        if url.lastPathComponent.hasPrefix("backup-") {
            guard url.lastPathComponent == "backup-\(header.id.uuidString.lowercased()).msbackup"
            else { throw BackupIssue.invalid }
        }
        try source.file.seek(toOffset: 0)
        let checked = try Self.inspect(source.file, id: header.id, key: key)
        digest = checked.digest
        try source.check()
        self.key = key
        self.header = header
        counts = checked.counts
        archive = source
    }

    func validateSource() throws { try archive.check() }

    func extract(into stage: URL, tree: RestoredTree?, started: () -> Void) throws {
        try archive.check()
        try archive.file.seek(toOffset: 0)
        let check = RestoreCatalog()
        try LocalRebuild.write(in: stage) { insert in
            let repeated = try ArchiveReader.verify(archive.file, id: header.id, key: key) { entry, block in
                try check.accept(entry, block, insert: insert, tree: tree)
                if check.rows.count == 1 { started() }
            }
            try check.finish()
            try archive.check()
            guard repeated == digest, check.counts == counts else { throw BackupIssue.changed }
        }
        // A cifra do banco mudou. Confira os bytes lógicos com a chave nova.
        try LocalSnapshot.read(directory: stage) { table, id, bytes in
            guard check.rows.removeValue(forKey: table + "/" + id) == Data(SHA256.hash(data: bytes))
            else { throw BackupIssue.database }
        }
        guard check.rows.isEmpty else { throw BackupIssue.database }
    }
}
