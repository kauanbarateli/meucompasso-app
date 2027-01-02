import Darwin
import Foundation

struct NotesTree: Sendable {
    let url: URL
    let root: FileHandle

    init(_ source: (URL, FileHandle)) {
        (url, root) = source
    }

    struct Mark: Equatable {
        let identity: DiskID
        let size: Int64
        let seconds: Int
        let fraction: Int
        init(_ info: stat) {
            identity = DiskID(info)
            size = info.st_size
            seconds = info.st_ctimespec.tv_sec
            fraction = info.st_ctimespec.tv_nsec
        }
    }

    // Não usar a lista do editor: a cópia inclui anexos, nomes ocultos,
    // pastas vazias e até Markdown que o editor não entende.
    func scan(excluding: [DiskID], into writer: ArchiveWriter? = nil, strict: Bool = false) throws -> [Data: Mark] {
        var marks: [Data: Mark] = [:]
        let original = try Folder.details(root)
        let volume = original.st_dev
        func walk(_ directory: FileHandle, _ prefix: String, _ depth: Int) throws {
            let info = try Folder.details(directory)
            guard depth <= 128 else { throw BackupIssue.notes }
            guard !excluding.contains(DiskID(info)) else { throw BackupIssue.overlap }
            let before = Mark(info)
            marks[Data(prefix.utf8)] = before
            let parent = directory.fileDescriptor
            let copy = openat(parent, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
            guard copy >= 0 else { throw BackupIssue.notes }
            guard let stream = fdopendir(copy) else {
                close(copy)
                throw BackupIssue.notes
            }
            defer { closedir(stream) }
            while true {
                errno = 0
                guard let entry = readdir(stream) else {
                    if errno != 0 { throw BackupIssue.notes }
                    break
                }
                guard let name = withUnsafeBytes(of: entry.pointee.d_name, {
                    String(bytes: $0.prefix(Int(entry.pointee.d_namlen)), encoding: .utf8)
                }) else { throw BackupIssue.notes }
                if name == "." || name == ".." { continue }
                var listed = stat()
                guard fstatat(parent, name, &listed, AT_SYMLINK_NOFOLLOW) == 0 else { throw BackupIssue.changed }
                let type = listed.st_mode & S_IFMT
                if type == S_IFLNK && !strict { continue }
                guard listed.st_dev == volume,
                      type == S_IFDIR || (type == S_IFREG && listed.st_nlink == 1) else { throw BackupIssue.notes }
                let flags = O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK | (type == S_IFDIR ? O_DIRECTORY : 0)
                let fd = openat(parent, name, flags)
                guard fd >= 0 else { throw BackupIssue.notes }
                let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
                defer { try? file.close() }
                let initial = Mark(listed)
                guard Mark(try Folder.details(file)) == initial else { throw BackupIssue.changed }
                var finder = [UInt8](repeating: 0, count: 32)
                let size = fgetxattr(fd, "com.apple.FinderInfo", &finder, 32, 0, 0)
                if size < 0 && errno != ENOATTR && errno != ENOTSUP { throw BackupIssue.notes }
                if size >= 10 && finder[8] & 0x80 != 0 {
                    if strict { throw BackupIssue.changed }
                    continue
                }
                let nameInCopy = prefix + name
                let modified = Int64(listed.st_mtimespec.tv_sec) * 1000 + Int64(listed.st_mtimespec.tv_nsec / 1_000_000)
                if type == S_IFDIR {
                    try writer?.append(BackupEntry(kind: .directory, name: nameInCopy, bytes: 0, modified: modified))
                    try walk(file, nameInCopy + "/", depth + 1)
                } else {
                    marks[Data(nameInCopy.utf8)] = initial
                    try writer?.append(BackupEntry(kind: .file, name: nameInCopy, bytes: listed.st_size,
                                                   modified: modified)) { count in
                        guard let chunk = try file.read(upToCount: count) else { throw BackupIssue.changed }
                        return chunk
                    }
                    guard Mark(try Folder.details(file)) == initial else { throw BackupIssue.changed }
                }
            }
            guard Mark(try Folder.details(directory)) == before else { throw BackupIssue.changed }
        }
        var current = stat()
        guard lstat(url.path, &current) == 0, DiskID(current) == DiskID(original) else { throw BackupIssue.notes }
        try writer?.append(BackupEntry(kind: .notes, name: "", bytes: 0))
        try walk(root, "", 0)
        return marks
    }
}
