import CryptoKit
import Darwin
import Foundation

extension Folder {
    func createFolder(_ name: String) throws -> Folder {
        try validate()
        guard mkdirat(fd, name, 0o700) == 0 else {
            throw errno == EEXIST ? BackupIssue.overlap : BackupIssue.system(errno)
        }
        let child = try Folder(url.appendingPathComponent(name, isDirectory: true))
        guard let current = try info(name), child.identity == DiskID(current),
              current.st_dev == identity.device else { throw BackupIssue.changed }
        return child
    }

    func store(_ bytes: Data, as name: String) throws {
        let file = try openFile(name, create: true)
        try file.write(contentsOf: bytes)
        try file.synchronize()
        try file.close()
    }
}

// Uma raiz exclusiva até a publicação. Cada componente só pode ser um diretório
// que acabou de ser criado nesta extração, no mesmo volume e sem seguir atalhos.
final class RestoredTree {
    private let root: Folder
    private var directories = [Data: ino_t]()
    private var dates = [(String, Int64)]()
    private var file: FileHandle?
    private var hash = SHA256()
    private var leaves = [Data: NotesTree.Mark]()

    init(_ root: Folder) {
        self.root = root
    }

    private func directory(_ parts: ArraySlice<String>) throws -> FileHandle {
        var current = root.handle
        var prefix = Data()
        for part in parts {
            if !prefix.isEmpty { prefix.append(47) }
            prefix.append(contentsOf: part.utf8)
            guard let expected = directories[prefix] else { throw BackupIssue.invalid }
            let fd = withExtendedLifetime(current) {
                openat(current.fileDescriptor, part, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW)
            }
            guard fd >= 0 else { throw BackupIssue.system(errno) }
            current = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            let info = try Folder.details(current)
            guard info.st_dev == root.identity.device, info.st_ino == expected else { throw BackupIssue.changed }
        }
        return current
    }

    private func parts(_ name: String) -> [String] {
        name.utf8.split(separator: 47).map { String(decoding: $0, as: UTF8.self) }
    }

    private func setDate(_ ms: Int64, on handle: FileHandle) throws {
        var attributes = attrlist()
        attributes.bitmapcount = UInt16(ATTR_BIT_MAP_COUNT)
        attributes.commonattr = attrgroup_t(ATTR_CMN_MODTIME)
        let seconds = ms / 1000 - (ms % 1000 < 0 ? 1 : 0)
        var time = timespec(tv_sec: Int(seconds), tv_nsec: Int((ms % 1000 + 1000) % 1000) * 1_000_000)
        let result = withUnsafeMutableBytes(of: &time) {
            fsetattrlist(handle.fileDescriptor, &attributes, $0.baseAddress!, $0.count, 0)
        }
        guard result == 0 else { throw BackupIssue.system(errno) }
    }

    func write(_ entry: BackupEntry, _ data: Data, first: Bool, last: Bool) throws {
        if first {
            try entry.validate()
            let path = parts(entry.name)
            guard let name = path.last else { throw BackupIssue.invalid }
            let parent = try directory(path.dropLast())
            defer { withExtendedLifetime(parent) {} }
            let fd = parent.fileDescriptor
            if entry.kind == .directory {
                guard mkdirat(fd, name, 0o700) == 0 else { throw BackupIssue.system(errno) }
                var info = stat()
                guard fstatat(fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0,
                      info.st_mode & S_IFMT == S_IFDIR, info.st_dev == root.identity.device
                else { throw BackupIssue.changed }
                directories[Data(entry.name.utf8)] = info.st_ino
                if let date = entry.modified { dates.append((entry.name, date)) }
                return
            }
            let target = openat(fd, name, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
            guard target >= 0 else { throw BackupIssue.system(errno) }
            file = FileHandle(fileDescriptor: target, closeOnDealloc: true)
            hash = SHA256()
        }
        guard let file else { throw BackupIssue.invalid }
        try file.write(contentsOf: data)
        hash.update(data: data)
        if !last { return }
        if let date = entry.modified { try setDate(date, on: file) }
        try file.synchronize()
        try file.seek(toOffset: 0)
        var readback = SHA256()
        while let block = try file.read(upToCount: 1_048_576), !block.isEmpty {
            readback.update(data: block)
        }
        let info = try Folder.details(file)
        guard readback.finalize() == hash.finalize(), info.st_size == entry.bytes, info.st_nlink == 1,
              info.st_dev == root.identity.device else { throw BackupIssue.changed }
        leaves[Data(entry.name.utf8)] = NotesTree.Mark(info)
        try file.close()
        self.file = nil
    }

    func finish() throws {
        guard file == nil else { throw BackupIssue.invalid }
        for (path, date) in dates.reversed() {
            try setDate(date, on: directory(parts(path)[...]))
        }
    }

    func verify(_ root: Folder) throws {
        guard self.root.identity == root.identity else { throw BackupIssue.changed }
        try root.validate()
        let marks = try NotesTree((root.url, root.handle)).scan(excluding: [], strict: true)
        guard marks.count == directories.count + leaves.count + 1,
              leaves.allSatisfy({ marks[$0.key] == $0.value }),
              directories.allSatisfy({ marks[$0.key + Data([47])]?.identity.inode == $0.value })
        else { throw BackupIssue.changed }
    }
}
