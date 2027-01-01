import CryptoKit
import Darwin
import Foundation

struct NoteInfo: Codable, Equatable, Sendable {
    let caminho: String
    let bytes: Int
    let soma: String
    let modificado: Int
}

struct Inventory: Equatable, Sendable {
    var files = [String: Stamp]()
    var folders = Set<String>()
    var inaccessible = Set<String>()
}

struct NoteFolder: Sendable {
    static let limit = 512 * 1024
    static let chunk = 384 * 1024
    let url: URL
    let identity: FileIdentity

    init(_ url: URL) throws {
        guard url.isFileURL else { throw NoteError.invalid }
        self.url = url
        identity = try Directory(name: url.path).identity
    }

    func root() throws -> Directory {
        let root = try Directory(name: url.path)
        guard root.identity == identity else { throw NoteError.folder }
        return root
    }

    // Para observar, bastam os metadados. A leitura e a gravação conferem os bytes.
    func inventory() throws -> Inventory {
        var result = Inventory()
        func walk(_ directory: Directory, prefix: String) throws {
            let children = try directory.entries { name in
                let path = prefix + name
                if path.utf8.count <= 1023 && (name.utf8.first != 46 || path == NotePath.trash) {
                    result.inaccessible.insert(path)
                }
            }
            for (name, info) in children {
                let path = prefix + name
                if info.st_mode & S_IFMT == S_IFDIR {
                    guard path.utf8.count <= 1023,
                          name.utf8.first != 46 || path == NotePath.trash else { continue }
                    do {
                        let child = try Directory(parent: directory.descriptor, name: name)
                        guard child.identity == FileIdentity(info) else { throw NoteError.changed }
                        try walk(child, prefix: path + "/")
                        if path.utf8.first != 46 { result.folders.insert(path) }
                    } catch NoteError.readOnly, NoteError.folder, NoteError.invalid, NoteError.io {
                        // Uma subárvore inacessível preserva o índice anterior. A raiz
                        // continua falhando por inteiro se a própria pasta sumiu.
                        result.inaccessible.insert(path)
                    }
                } else if info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1,
                          (try? NotePath(path)) != nil {
                    result.files[path] = Stamp(info)
                }
            }
        }
        try walk(root(), prefix: "")
        _ = try root()
        return result
    }

    func list() throws -> [NoteInfo] {
        try scan().files
    }

    // A lista, os cadernos e as lacunas vêm da mesma passagem pelo disco.
    func scan() throws -> (files: [NoteInfo], folders: [String], inaccessible: [String]) {
        let snapshot = try inventory()
        let entries = snapshot.files
        var inaccessible = snapshot.inaccessible
        let base = try root()
        var result = [NoteInfo]()
        for path in entries.keys.sorted() {
            let note = try NotePath(path)
            do {
                let parent = try base.parent(of: note)
                let data = try inspect(parent, note.file)
                guard data.stamp == entries[path] else { throw NoteError.changed }
                result.append(NoteInfo(caminho: path, bytes: Int(data.stamp.size),
                                       soma: data.hash, modificado: data.stamp.modified))
            } catch NoteError.readOnly, NoteError.io {
                inaccessible.insert(path)
            } catch NoteError.invalid {
                continue // Alias do Finder, mesmo se o nome terminar em .md.
            } catch NoteError.missing {
                throw NoteError.changed
            }
        }
        _ = try root()
        return (result, snapshot.folders.sorted(), inaccessible.sorted())
    }

    struct Content {
        let hash: String
        let stamp: Stamp
        let block: Data
    }

    private func inspect(_ directory: Directory, _ name: String, offset: Int? = nil) throws -> Content {
        let handle = try directory.openFile(name)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(handle.fileDescriptor, &info) == 0 else { throw NoteError.io }
        let first = Stamp(info)
        var hash = SHA256()
        var count = 0
        var block = Data()
        while true {
            let data: Data
            do {
                guard let chunk = try handle.read(upToCount: 64 * 1024), !chunk.isEmpty else { break }
                data = chunk
            } catch {
                throw NoteError.io
            }
            hash.update(data: data)
            if let offset {
                let start = max(count, offset)
                let end = min(count + data.count, offset + Self.chunk)
                if start < end { block.append(data[(start - count)..<(end - count)]) }
            }
            count += data.count
        }
        guard fstat(handle.fileDescriptor, &info) == 0, Stamp(info) == first,
              count == first.size else { throw NoteError.changed }
        let digest = hash.finalize().map { String(format: "%02x", $0) }.joined()
        return Content(hash: digest, stamp: first, block: block)
    }

    func read(_ path: String, offset: Int = 0) throws -> Content {
        guard offset >= 0, offset <= Int.max - Self.chunk else { throw NoteError.invalid }
        let note = try NotePath(path)
        let content = try inspect(root().parent(of: note), note.file, offset: offset)
        guard offset <= content.stamp.size else { throw NoteError.changed }
        _ = try root()
        return content
    }

    private func match(_ directory: Directory, _ name: String, _ expected: String) throws -> Content {
        do {
            let content = try inspect(directory, name)
            guard content.hash == expected else { throw NoteError.changed }
            return content
        } catch NoteError.missing { throw NoteError.changed }
    }

    // Copiar só metadados, entre descritores. O caminho pode ser trocado por
    // outro editor enquanto gravamos. A data de edição é a do texto novo.
    private func preserveMetadata(in parent: Directory, name: String, expected: Stamp,
                                  destination: Int32) throws {
        let source = try parent.openFile(name)
        defer { try? source.close() }
        var original = stat()
        var written = stat()
        guard fstat(source.fileDescriptor, &original) == 0, Stamp(original) == expected,
              fstat(destination, &written) == 0 else { throw NoteError.changed }
        guard fcopyfile(source.fileDescriptor, destination, nil, copyfile_flags_t(COPYFILE_METADATA)) == 0
        else { throw NoteError.io }

        var attributes = attrlist()
        attributes.bitmapcount = UInt16(ATTR_BIT_MAP_COUNT)
        attributes.commonattr = attrgroup_t(ATTR_CMN_CRTIME | ATTR_CMN_MODTIME)
        var times = [original.st_birthtimespec, written.st_mtimespec]
        let status = times.withUnsafeMutableBytes { bytes in
            fsetattrlist(destination, &attributes, bytes.baseAddress!, bytes.count, 0)
        }
        var copied = stat()
        guard status == 0, fstat(destination, &copied) == 0,
              (copied.st_mode & 0o777) == (original.st_mode & 0o777) else { throw NoteError.io }
        guard fstat(source.fileDescriptor, &original) == 0, Stamp(original) == expected
        else { throw NoteError.changed }
    }

    // O temporário é irmão da nota e nunca aparece no inventário. Não há gravação
    // sobre o arquivo aberto. A troca atômica mantém o anterior até a conferência.
    func write(_ path: String, data: Data, expected: String?) throws -> String {
        guard data.count <= Self.limit else { throw NoteError.readOnly }
        guard String(data: data, encoding: .utf8) != nil else { throw NoteError.invalid }
        let note = try NotePath(path)
        let parent: Directory
        do { parent = try root().parent(of: note, create: expected == nil) }
        catch NoteError.missing { throw NoteError.changed }
        defer { withExtendedLifetime(parent) {} }
        let dir = parent.descriptor
        let temporary = ".saving-" + UUID().uuidString
        let fd = openat(dir, temporary, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw NoteError.io }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var cleanup = true
        defer {
            try? output.close()
            if cleanup { _ = unlinkat(dir, temporary, 0) }
        }
        #if PROVA_LOCAL
        if CommandLine.arguments.dropFirst().first == "areaCrash", expected != nil, path == "Retomar.md" {
            try output.write(contentsOf: data.prefix(data.count / 2))
            try output.synchronize()
            FileHandle.standardOutput.write(Data("metade do temporário\n".utf8))
            kill(getpid(), SIGKILL)
        }
        #endif
        #if INTERRUPT_NOTE
        try output.write(contentsOf: data.prefix(data.count / 2))
        try output.synchronize()
        kill(getpid(), SIGKILL)
        #else
        try output.write(contentsOf: data)
        #endif
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        let previous = try expected.map { try match(parent, note.file, $0) }
        if let previous {
            guard previous.stamp.size <= Self.limit else { throw NoteError.readOnly }
            try preserveMetadata(in: parent, name: note.file, expected: previous.stamp, destination: fd)
        }
        try output.synchronize()
        guard try root().parent(of: note).identity == parent.identity else { throw NoteError.changed }
        if let previous {
            var current = stat()
            guard fstatat(dir, note.file, &current, AT_SYMLINK_NOFOLLOW) == 0, Stamp(current) == previous.stamp
            else { throw NoteError.changed }
        }
        let flag = UInt32(previous == nil ? RENAME_EXCL : RENAME_SWAP)
        guard renameatx_np(dir, temporary, dir, note.file, flag) == 0 else {
            if errno == EEXIST || errno == ENOENT { throw NoteError.changed }
            throw NoteError.io
        }
        cleanup = false
        if let previous {
            // Uma edição externa entre a última leitura e a troca também fica protegida.
            let old = try? inspect(parent, temporary)
            guard old?.hash == previous.hash, old?.stamp.file == previous.stamp.file else {
                if (try? inspect(parent, note.file).hash) == digest,
                   renameatx_np(dir, temporary, dir, note.file, UInt32(RENAME_SWAP)) == 0 {
                    cleanup = true
                }
                throw NoteError.changed
            }
            cleanup = true
        }
        return digest
    }

    func move(_ path: String, to destination: String, expected: String) throws {
        let note = try NotePath(path)
        let target = try NotePath(destination)
        let from = try root().parent(of: note)
        let before = try match(from, note.file, expected)
        let to = try root().parent(of: target, create: true)
        guard try root().parent(of: note).identity == from.identity,
              try root().parent(of: target).identity == to.identity else { throw NoteError.changed }
        guard renameatx_np(from.descriptor, note.file, to.descriptor, target.file, UInt32(RENAME_EXCL)) == 0 else {
            if errno == EEXIST || errno == ENOENT { throw NoteError.changed }
            throw NoteError.io
        }
        let moved = try? inspect(to, target.file)
        guard moved?.hash == expected, moved?.stamp.file == before.stamp.file else {
            _ = renameatx_np(to.descriptor, target.file, from.descriptor, note.file, UInt32(RENAME_EXCL))
            throw NoteError.changed
        }
    }

    func delete(_ path: String, expected: String) throws {
        let note = try NotePath(path)
        guard note.trashed else { throw NoteError.invalid }
        let parent = try root().parent(of: note)
        let before = try match(parent, note.file, expected)
        guard try root().parent(of: note).identity == parent.identity else { throw NoteError.changed }
        let hidden = ".deleting-" + UUID().uuidString
        guard renameatx_np(parent.descriptor, note.file, parent.descriptor, hidden, UInt32(RENAME_EXCL)) == 0
        else { throw NoteError.changed }
        let staged = try? inspect(parent, hidden)
        guard staged?.hash == expected, staged?.stamp.file == before.stamp.file,
              unlinkat(parent.descriptor, hidden, 0) == 0 else {
            _ = renameatx_np(parent.descriptor, hidden, parent.descriptor, note.file, UInt32(RENAME_EXCL))
            throw NoteError.changed
        }
    }
}
