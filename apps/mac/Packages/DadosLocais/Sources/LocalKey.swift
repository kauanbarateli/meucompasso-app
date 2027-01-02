import CryptoKit
import Darwin
import Foundation

enum LocalKey {
    static func create(_ directory: URL) throws -> SymmetricKey {
        let file = directory.appendingPathComponent("local.key")
        let fd = Darwin.open(file.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw LocalDatabase.Issue.key }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        let key = SymmetricKey(size: .bits256)
        try handle.write(contentsOf: key.withUnsafeBytes { Data($0) })
        try handle.synchronize()
        try handle.close()
        return key
    }

    static func read(_ directory: URL) throws -> SymmetricKey {
        let file = directory.appendingPathComponent("local.key")
        let fd = Darwin.open(file.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw LocalDatabase.Issue.key }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              info.st_mode & 0o777 == 0o600, info.st_uid == geteuid(),
              info.st_nlink == 1, info.st_size == 32,
              let data = try? handle.read(upToCount: 33), data.count == 32
        else { throw LocalDatabase.Issue.key }
        return SymmetricKey(data: data)
    }
}
