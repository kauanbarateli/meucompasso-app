import CryptoKit
import Darwin
import Foundation

enum BackupIssue: String, Error, Codable {
    case noFolder = "sem_pasta"
    case missing = "disco_ausente"
    case full = "sem_espaco"
    case denied = "sem_permissao"
    case notes = "notas_indisponiveis"
    case changed = "origem_mudou"
    case database = "banco_ilegivel"
    case overlap = "pasta_invalida"
    case invalid = "copia_invalida"
    case version = "versao_mais_nova"
    case truncated = "copia_incompleta"
    case confirmation = "confirmacao_invalida"
    case reopen = "reabrir_app"
    case key = "chave_invalida"
    case busy = "em_andamento"
    case io = "sem_resposta"

    static func system(_ code: Int32) -> Self {
        switch code {
        case EACCES, EPERM, EROFS: return .denied
        case ENOSPC, EDQUOT: return .full
        case ENOENT, ENODEV, ENXIO, ENOTDIR, ELOOP, ESTALE: return .missing
        default: return .io
        }
    }

    static func wrap(_ error: Error) -> Self {
        if let issue = error as? Self { return issue }
        let ns = error as NSError
        if ns.domain == NSPOSIXErrorDomain { return system(Int32(clamping: ns.code)) }
        if let cocoa = error as? CocoaError {
            switch cocoa.code {
            case .fileWriteOutOfSpace: return .full
            case .fileWriteNoPermission, .fileWriteVolumeReadOnly, .fileReadNoPermission: return .denied
            case .fileReadNoSuchFile, .fileNoSuchFile: return .missing
            default: break
            }
        }
        if let cause = ns.userInfo[NSUnderlyingErrorKey] as? NSError, cause.domain == NSPOSIXErrorDomain {
            return system(Int32(clamping: cause.code))
        }
        return .io
    }
}

struct DiskID: Codable, Equatable, Sendable {
    let device: dev_t
    let inode: ino_t
    let birth: Int
    let fraction: Int

    init(_ info: stat) {
        device = info.st_dev
        inode = info.st_ino
        birth = info.st_birthtimespec.tv_sec
        fraction = info.st_birthtimespec.tv_nsec
    }

    func matches(_ other: Self, sameVolume: Bool) -> Bool {
        (sameVolume || device == other.device) && inode == other.inode &&
        birth == other.birth && fraction == other.fraction
    }
}

struct Folder: Sendable {
    let url: URL
    let handle: FileHandle
    let identity: DiskID
    var fd: Int32 { handle.fileDescriptor }

    init(_ url: URL, privateMode: Bool = false) throws {
        guard url.isFileURL else { throw BackupIssue.missing }
        let fd = open(url.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW)
        guard fd >= 0 else { throw BackupIssue.system(errno) }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        let info = try Self.details(file)
        if privateMode {
            guard info.st_mode & 0o777 == 0o700, info.st_uid == geteuid() else { throw BackupIssue.key }
        }
        self.url = url
        handle = file
        identity = DiskID(info)
    }

    static func details(_ file: FileHandle) throws -> stat {
        var info = stat()
        guard fstat(file.fileDescriptor, &info) == 0 else { throw BackupIssue.system(errno) }
        return info
    }

    func validate(writable: Bool = true) throws {
        var info = stat()
        guard lstat(url.path, &info) == 0 else { throw BackupIssue.system(errno) }
        guard DiskID(info) == identity else { throw BackupIssue.missing }
        if writable, faccessat(fd, ".", W_OK | X_OK, 0) != 0 { throw BackupIssue.system(errno) }
    }

    func info(_ name: String) throws -> stat? {
        var info = stat()
        guard fstatat(fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
            if errno == ENOENT { return nil }
            throw BackupIssue.system(errno)
        }
        return info
    }

    func openFile(_ name: String, create: Bool = false) throws -> FileHandle {
        let mode = create ? O_WRONLY | O_CREAT | O_EXCL : O_RDONLY
        let descriptor = openat(fd, name, mode | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK, 0o600)
        guard descriptor >= 0 else { throw BackupIssue.system(errno) }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        let info = try Self.details(handle)
        guard info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1, info.st_dev == identity.device
        else { throw BackupIssue.invalid }
        return handle
    }

    func rename(_ name: String, to target: String, replacing: Bool = false) throws {
        guard renameatx_np(fd, name, fd, target, replacing ? 0 : UInt32(RENAME_EXCL)) == 0
        else { throw BackupIssue.system(errno) }
    }

    func remove(_ name: String, matching expected: DiskID) {
        guard let current = try? info(name), current.st_nlink == 1, DiskID(current) == expected else { return }
        _ = unlinkat(fd, name, 0)
    }
}

struct Destination: Codable, Sendable {
    let bookmark: Data
    let identity: DiskID
    let path: String
    let volume: UUID?

    private static func volumeID(_ url: URL) -> UUID? {
        let fresh = URL(fileURLWithPath: url.path, isDirectory: true)
        guard let text = try? fresh.resourceValues(forKeys: [.volumeUUIDStringKey]).volumeUUIDString,
              let uuid = UUID(uuidString: text), uuid.uuidString != "00000000-0000-0000-0000-000000000000"
        else { return nil }
        return uuid
    }

    init(_ folder: Folder, scoped: Bool) throws {
        identity = folder.identity
        path = folder.url.standardizedFileURL.path
        volume = Self.volumeID(folder.url)
        bookmark = try folder.url.bookmarkData(options: scoped ? .withSecurityScope : [],
                                               includingResourceValuesForKeys: nil, relativeTo: nil)
        try folder.validate()
    }

    func matches(_ folder: Folder) -> Bool {
        let current = Self.volumeID(folder.url)
        return path == folder.url.standardizedFileURL.path &&
            (volume == nil || volume == current) &&
            identity.matches(folder.identity, sameVolume: volume != nil && volume == current)
    }

    func access<T>(scoped: Bool, _ use: (Folder, Bool) throws -> T) throws -> T {
        var stale = false
        let options: URL.BookmarkResolutionOptions = scoped
            ? [.withoutUI, .withoutMounting, .withSecurityScope] : [.withoutUI, .withoutMounting]
        let url: URL
        do {
            url = try URL(resolvingBookmarkData: bookmark, options: options, relativeTo: nil,
                          bookmarkDataIsStale: &stale)
        } catch { throw BackupIssue.wrap(error) == .denied ? BackupIssue.denied : .missing }
        if scoped, !url.startAccessingSecurityScopedResource() { throw BackupIssue.denied }
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let folder = try Folder(url)
        guard matches(folder) else { throw BackupIssue.missing }
        return try use(folder, stale)
    }
}

/// A chave não é um registro do motor. A pasta privada já é excluída do Time Machine.
struct BackupStorage {
    private static let secret = "recovery.key"
    private static let settings = "backup.state"
    let folder: Folder
    let key: SymmetricKey

    init(_ directory: URL, create: Bool, initialKey: SymmetricKey? = nil) throws {
        let root = try Folder(directory, privateMode: true)
        if create {
            var live = directory
            var policy = URLResourceValues()
            policy.isExcludedFromBackup = true
            try live.setResourceValues(policy)
        }
        if try root.info(Self.secret) == nil {
            guard try root.info(Self.settings) == nil else { throw BackupIssue.key }
            guard create else { throw BackupIssue.noFolder }
            let new = initialKey ?? SymmetricKey(size: .bits256)
            try Self.save(new.withUnsafeBytes { Data($0) }, in: root, name: Self.secret, replacing: false)
        }
        folder = root
        key = try SymmetricKey(data: Self.read(Self.secret, in: root, limit: 32))
        guard key.bitCount == 256 else { throw BackupIssue.key }
    }

    func lock() throws -> FileHandle {
        let file = try folder.openFile(Self.secret)
        guard flock(file.fileDescriptor, LOCK_EX | LOCK_NB) == 0 else { throw BackupIssue.busy }
        return file
    }

    private static func read(_ name: String, in root: Folder, limit: Int64) throws -> Data {
        let file = try root.openFile(name)
        defer { try? file.close() }
        let info = try Folder.details(file)
        guard info.st_uid == geteuid(), info.st_mode & 0o777 == 0o600, info.st_size <= limit,
              let data = try file.read(upToCount: Int(limit) + 1), data.count == info.st_size
        else { throw BackupIssue.key }
        return data
    }

    private static func save(_ data: Data, in folder: Folder, name: String, replacing: Bool) throws {
        let temp = ".setup-\(UUID().uuidString)"
        let file = try folder.openFile(temp, create: true)
        let identity = DiskID(try Folder.details(file))
        defer { folder.remove(temp, matching: identity) }
        try file.write(contentsOf: data)
        try file.synchronize()
        try file.close()
        try folder.rename(temp, to: name, replacing: replacing)
    }

    private var settingsKey: SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: key, salt: Data(), info: Data("backup.state/1".utf8),
                                outputByteCount: 32)
    }

    func load() throws -> Settings? {
        guard try folder.info(Self.settings) != nil else { return nil }
        let data = try Self.read(Self.settings, in: folder, limit: 8_388_608)
        do {
            let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: data), using: settingsKey)
            return try JSONDecoder().decode(Settings.self, from: plain)
        } catch { throw BackupIssue.key }
    }

    func save(_ state: Settings) throws {
        let plain = try JSONEncoder().encode(state)
        guard let data = try AES.GCM.seal(plain, using: settingsKey).combined, data.count <= 8_388_608
        else { throw BackupIssue.io }
        try Self.save(data, in: folder, name: Self.settings, replacing: true)
    }
}
