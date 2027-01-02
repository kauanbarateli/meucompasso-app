import Darwin
import Foundation

enum NoteError: String, Error {
    case invalid = "invalido"
    case changed = "arquivo_mudou"
    case missing = "nao_encontrado"
    case folder = "pasta_ausente"
    case readOnly = "somente_leitura"
    case io = "sem_resposta"

    static func system(_ code: Int32, otherwise fallback: NoteError = .io) -> NoteError {
        switch code {
        case EPERM, EACCES, EROFS: return .readOnly
        default: return fallback
        }
    }

    // FileHandle pode envolver o erro POSIX em um erro de leitura ou escrita.
    static func handle(_ error: Error) -> NoteError {
        let issue = error as NSError
        if issue.domain == NSPOSIXErrorDomain { return system(Int32(clamping: issue.code)) }
        if let cocoa = error as? CocoaError,
           [.fileReadNoPermission, .fileWriteNoPermission, .fileWriteVolumeReadOnly].contains(cocoa.code) {
            return .readOnly
        }
        if let cause = issue.userInfo[NSUnderlyingErrorKey] as? NSError, cause.domain == NSPOSIXErrorDomain {
            return system(Int32(clamping: cause.code))
        }
        return .io
    }
}

func requireMutable(_ info: stat) throws {
    let protected = UInt32(UF_IMMUTABLE | SF_IMMUTABLE | UF_APPEND | SF_APPEND)
    guard info.st_flags & protected == 0 else { throw NoteError.readOnly }
}

struct NotePath {
    static let trash = ".excluidas"
    let directories: [String]
    let file: String
    var trashed: Bool { directories.first == Self.trash }

    // Um prefixo parecido não autoriza tocar nos demais arquivos ocultos.
    static func isStaging(_ name: String) -> Bool {
        guard let dash = name.firstIndex(of: "-"),
              name[..<dash] == ".saving" || name[..<dash] == ".deleting" else { return false }
        let suffix = String(name[name.index(after: dash)...])
        return suffix.utf8.count == 36 && UUID(uuidString: suffix)?.uuidString == suffix.uppercased()
    }

    static func accepts(_ name: String) -> Bool {
        !name.isEmpty && name.utf8.count <= 255 && name.utf8.first != 46 &&
            !name.unicodeScalars.contains {
                $0 == "/" || $0 == "\\" || $0 == ":" || $0 == "\u{2028}" || $0 == "\u{2029}" ||
                    $0.properties.generalCategory == .control
            }
    }

    init(_ relative: String) throws {
        // Separar pelos bytes impede que uma marca combinante disfarce a barra.
        let parts = relative.utf8.split(separator: 47, omittingEmptySubsequences: false)
            .map { String(decoding: $0, as: UTF8.self) }
        guard relative.utf8.count <= 1023, let name = parts.last,
              name.lowercased().hasSuffix(".md") else { throw NoteError.invalid }
        for (index, part) in parts.enumerated() {
            guard Self.accepts(part) || (index == 0 && part == Self.trash)
            else { throw NoteError.invalid }
        }
        directories = Array(parts.dropLast())
        file = name
    }
}

struct FileIdentity: Codable, Equatable, Sendable {
    let volume: dev_t
    let inode: ino_t
    let birth: Int
    let fraction: Int
    init(_ info: stat) {
        volume = info.st_dev
        inode = info.st_ino
        birth = info.st_birthtimespec.tv_sec
        fraction = info.st_birthtimespec.tv_nsec
    }
}

struct Stamp: Equatable, Sendable {
    let file: FileIdentity
    let size: Int64
    let modified: Int
    let seconds: Int
    let fraction: Int
    init(_ info: stat) {
        file = FileIdentity(info)
        size = info.st_size
        modified = info.st_mtimespec.tv_sec * 1000 + info.st_mtimespec.tv_nsec / 1_000_000
        seconds = info.st_ctimespec.tv_sec
        fraction = info.st_ctimespec.tv_nsec
    }
}

// Cada nome é aberto a partir do descritor do pai, sem seguir links em nenhum nível.
final class Directory {
    let descriptor: Int32
    let identity: FileIdentity

    init(parent: Int32 = AT_FDCWD, name: String) throws {
        let fd = openat(parent, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else {
            if parent == AT_FDCWD { throw NoteError.folder }
            if errno == ENOENT { throw NoteError.missing }
            throw NoteError.system(errno, otherwise: .invalid)
        }
        var info = stat()
        guard fstat(fd, &info) == 0 else {
            let issue = NoteError.system(errno)
            close(fd)
            throw issue
        }
        descriptor = fd
        identity = FileIdentity(info)
    }

    deinit { close(descriptor) }

    // A troca altera a entrada na pasta. Um .md 0444 pode ser substituído
    // nela, desde que a nota não esteja bloqueada pelo Finder.
    func requireWritable() throws {
        var info = stat()
        guard fstat(descriptor, &info) == 0 else { throw NoteError.system(errno) }
        try requireMutable(info)
        guard faccessat(descriptor, ".", W_OK | X_OK, 0) == 0 else { throw NoteError.system(errno) }
    }

    func parent(of path: NotePath, create: Bool = false, restoring source: NotePath? = nil) throws -> Directory {
        // A volta de Excluídas só recria o caminho de origem, mesmo ao resolver
        // um conflito no nome do arquivo. A escrita comum mantém o limite anterior.
        let restoring = source.map { $0.trashed && $0.directories.dropFirst().elementsEqual(path.directories) } ?? false
        var parent = self
        for name in path.directories {
            let fd = parent.descriptor
            if create && (path.trashed || restoring || path.directories.count <= 1) {
                guard mkdirat(fd, name, 0o700) == 0 || errno == EEXIST else { throw NoteError.system(errno) }
            }
            let next = try withExtendedLifetime(parent) { try Directory(parent: fd, name: name) }
            guard next.identity.volume == identity.volume else { throw NoteError.invalid }
            parent = next
        }
        return parent
    }

    func entries(forRemoval: Bool = false, inaccessible: ((String) -> Void)? = nil) throws -> [(String, stat)] {
        func failure(_ code: Int32) -> NoteError {
            forRemoval ? NoteError.system(code, otherwise: .folder) : .folder
        }
        guard faccessat(descriptor, ".", R_OK | X_OK, 0) == 0 else { throw failure(errno) }
        let copy = openat(descriptor, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard copy >= 0 else { throw failure(errno) }
        guard let stream = fdopendir(copy) else {
            let issue = failure(errno)
            close(copy)
            throw issue
        }
        defer { closedir(stream) }
        var result: [(String, stat)] = []
        while true {
            errno = 0
            guard let entry = readdir(stream) else {
                if errno != 0 { throw failure(errno) }
                return result
            }
            let name = withUnsafeBytes(of: entry.pointee.d_name) {
                String(bytes: $0.prefix(Int(entry.pointee.d_namlen)), encoding: .utf8)
            }
            if name == "." || name == ".." { continue }
            // Para remover, até um nome oculto, ilegível ou de outro volume conta.
            if forRemoval && name != ".DS_Store" { throw NoteError.invalid }
            guard let name, forRemoval || NotePath.accepts(name) || name == NotePath.trash || NotePath.isStaging(name)
            else { continue }
            var info = stat()
            guard fstatat(descriptor, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
                if errno == ENOENT { continue }
                if !forRemoval, let inaccessible, errno == EACCES || errno == EPERM {
                    inaccessible(name)
                    continue
                }
                throw failure(errno)
            }
            if forRemoval {
                guard info.st_dev == identity.volume, info.st_mode & S_IFMT == S_IFREG,
                      info.st_nlink == 1 else { throw NoteError.invalid }
            }
            guard info.st_dev == identity.volume else { continue }
            result.append((name, info))
        }
    }

    func openFile(_ name: String) throws -> FileHandle {
        let fd = openat(descriptor, name, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else {
            if errno == ENOENT { throw NoteError.missing }
            if errno == ELOOP || errno == EISDIR { throw NoteError.invalid }
            throw NoteError.system(errno)
        }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw NoteError.system(errno) }
        guard info.st_dev == identity.volume,
              info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 else { throw NoteError.invalid }
        // kIsAlias nos flags do Finder. Um alias é arquivo comum para openat.
        var finder = [UInt8](repeating: 0, count: 32)
        let size = fgetxattr(fd, "com.apple.FinderInfo", &finder, 32, 0, 0)
        if size < 0, NoteError.system(errno) == .readOnly { throw NoteError.readOnly }
        if size >= 10 && finder[8] & 0x80 != 0 { throw NoteError.invalid }
        return handle
    }
}
