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
    var interrupted = Set<String>()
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
                } else if info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 {
                    if NotePath.isStaging(name) { result.interrupted.insert(prefix) }
                    else if (try? NotePath(path)) != nil { result.files[path] = Stamp(info) }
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
        var snapshot = try inventory()
        // O observador só coleta. A recuperação roda na mesma fila das gravações.
        if !snapshot.interrupted.isEmpty {
            for prefix in snapshot.interrupted {
                try? recover(prefix: prefix)
            }
            snapshot = try inventory()
        }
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
        #if PROVA_LOCAL
        if CommandLine.arguments.dropFirst().first == "areaRebuild" {
            let recovered = result.filter { $0.caminho.contains("Recuperada ") }.count
            let trash = result.filter { $0.caminho.hasPrefix(".excluidas/") }.count
            let sub = result.filter { $0.caminho.hasPrefix("Materiais/") }.count
            let files = try root().entries().filter { $0.0.hasSuffix(".txt") }.count
            let counts = "disco\(result.count) extra\(recovered) lixo\(trash) sub\(sub) txt\(files) sem\(inaccessible.count) bytes\(result.map { $0.bytes })\n"
            FileHandle.standardOutput.write(Data(counts.utf8))
        }
        #endif
        return (result, snapshot.folders.sorted(), inaccessible.sorted())
    }

    struct Content {
        let hash: String
        let stamp: Stamp
        let block: Data
    }

    private func inspect(_ directory: Directory, _ name: String, offset: Int? = nil,
                         forMutation: Bool = false) throws -> Content {
        let handle = try directory.openFile(name)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(handle.fileDescriptor, &info) == 0 else { throw NoteError.system(errno) }
        if forMutation { try requireMutable(info) }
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
                throw NoteError.handle(error)
            }
            hash.update(data: data)
            if let offset {
                let start = max(count, offset)
                let end = min(count + data.count, offset + Self.chunk)
                if start < end { block.append(data[(start - count)..<(end - count)]) }
            }
            count += data.count
        }
        guard fstat(handle.fileDescriptor, &info) == 0 else { throw NoteError.system(errno) }
        if forMutation { try requireMutable(info) }
        guard Stamp(info) == first, count == first.size else { throw NoteError.changed }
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
            let content = try inspect(directory, name, forMutation: true)
            guard content.hash == expected else { throw NoteError.changed }
            return content
        } catch NoteError.missing { throw NoteError.changed }
    }

    private func verifyMoved(_ directory: Directory, _ name: String, original: Content) throws {
        do {
            let moved = try match(directory, name, original.hash)
            guard moved.stamp.file == original.stamp.file else { throw NoteError.changed }
        } catch NoteError.readOnly {
            throw NoteError.readOnly
        } catch {
            throw NoteError.changed
        }
    }

    // O nome viaja junto com os bytes mesmo onde atributos estendidos não
    // funcionam. UUID v8: marcador A e tamanho esperado nos últimos 24 bits.
    // Os outros 98 bits aleatórios e O_EXCL evitam colisões. Nunca usamos
    // essa informação para descartar dados, só para identificar um fragmento.
    static func savingName(size: Int) -> String {
        var id = UUID().uuid
        id.6 = (id.6 & 0x0f) | 0x80
        id.13 = 0xa0 | UInt8(size >> 16)
        id.14 = UInt8(truncatingIfNeeded: size >> 8)
        id.15 = UInt8(truncatingIfNeeded: size)
        return ".saving-" + UUID(uuid: id).uuidString
    }

    private func isFragment(_ name: String, size: Int64) -> Bool {
        guard name.hasPrefix(".saving-"),
              let id = UUID(uuidString: String(name.dropFirst(".saving-".count)))?.uuid,
              id.6 >> 4 == 8, id.13 >> 4 == 0xa else { return false }
        let expected = (Int64(id.13 & 0xf) << 16) | (Int64(id.14) << 8) | Int64(id.15)
        return size < expected && expected <= Self.limit
    }

    // Também é chamado ao remover um caderno sem uma listagem anterior.
    func recover(prefix: String, removing: Directory? = nil) throws {
        let location = try NotePath(prefix + "x.md")
        let directory = try root().parent(of: location)
        if let removing {
            guard !location.directories.isEmpty, removing.identity == directory.identity
            else { throw NoteError.changed }
        }
        let entries = try directory.entries()
        for (name, info) in entries where NotePath.isStaging(name) {
            guard info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 else { continue }
            do {
                try recover(name, stamp: Stamp(info), in: directory, location: location,
                            siblings: entries, removing: removing != nil)
            } catch {
                // Uma sobra bloqueada espera a próxima leitura sem esconder as notas.
                if removing != nil { throw error }
            }
        }
    }

    private func recover(_ name: String, stamp: Stamp, in directory: Directory,
                         location: NotePath, siblings: [(String, stat)], removing: Bool) throws {
        let file = try directory.openFile(name)
        defer { try? file.close() }
        let fd = file.fileDescriptor
        guard flock(fd, LOCK_EX | LOCK_NB) == 0 else { throw NoteError.changed }
        var info = stat()
        guard fstat(fd, &info) == 0, Stamp(info) == stamp else { throw NoteError.changed }
        try directory.requireWritable()
        let content = try inspect(directory, name, forMutation: true)
        guard content.stamp == stamp else { throw NoteError.changed }
        let deleting = name.hasPrefix(".deleting-")
        let partial = isFragment(name, size: stamp.size)

        // Só descartar se TODOS os bytes já estiverem em uma nota irmã.
        // A ponte não conhece a fila. Na dúvida, conservar os bytes.
        if !deleting && !partial {
            for (other, state) in siblings where other.lowercased().hasSuffix(".md") &&
                state.st_size == stamp.size && state.st_mode & S_IFMT == S_IFREG && state.st_nlink == 1 {
                guard let copy = try? inspect(directory, other), copy.hash == content.hash,
                      copy.stamp == Stamp(state) else { continue }
                guard try root().parent(of: location).identity == directory.identity,
                      fstatat(directory.descriptor, other, &info, AT_SYMLINK_NOFOLLOW) == 0,
                      Stamp(info) == copy.stamp,
                      fstatat(directory.descriptor, name, &info, AT_SYMLINK_NOFOLLOW) == 0,
                      Stamp(info) == stamp else { throw NoteError.changed }
                // Isolar com um nome novo antes de apagar. Uma troca do nome
                // original não pode retirar um arquivo que não foi conferido.
                let isolated = ".saving-" + UUID().uuidString
                let dir = directory.descriptor
                guard renameatx_np(dir, name, dir, isolated, UInt32(RENAME_EXCL)) == 0
                else { throw NoteError.system(errno) }
                // Se algo mudou, a sobra ainda será recuperável na próxima leitura.
                try verifyMoved(directory, isolated, original: content)
                guard try root().parent(of: location).identity == directory.identity,
                      fstatat(dir, other, &info, AT_SYMLINK_NOFOLLOW) == 0,
                      Stamp(info) == copy.stamp else { throw NoteError.changed }
                guard unlinkat(dir, isolated, 0) == 0 else { throw NoteError.system(errno) }
                return
            }
        }

        // Uma fração conhecida não é uma nota pronta. Fica visível como texto
        // na raiz, sem prender o caderno nem concorrer com a retomada da fila.
        var parts = location.directories
        if removing { parts.removeLast() }
        if deleting && !location.trashed { parts.insert(NotePath.trash, at: 0) }
        if partial { parts = location.trashed ? [NotePath.trash] : [] }
        let recovered = (partial ? "Trecho recuperado " : "Recuperada ") + UUID().uuidString
        let prefix = parts.isEmpty ? "" : parts.joined(separator: "/") + "/"
        let fallback = deleting || location.trashed ? NotePath.trash + "/" : ""
        let target = try NotePath((prefix.utf8.count + recovered.utf8.count + 3 <= 1023 ? prefix : fallback)
                                  + recovered + ".md")
        let to = try root().parent(of: target, create: target.trashed)
        let newName = partial ? recovered + ".txt" : target.file
        try to.requireWritable()
        guard try root().parent(of: location).identity == directory.identity,
              try root().parent(of: target).identity == to.identity,
              fstatat(directory.descriptor, name, &info, AT_SYMLINK_NOFOLLOW) == 0,
              Stamp(info) == stamp else { throw NoteError.changed }
        let flag = UInt32(RENAME_EXCL)
        guard renameatx_np(directory.descriptor, name, to.descriptor, newName, flag) == 0
        else { throw NoteError.system(errno) }
        do {
            try verifyMoved(to, newName, original: content)
        } catch {
            _ = renameatx_np(to.descriptor, newName, directory.descriptor, name, flag)
            throw error
        }
    }

    typealias CopyAttributes = (Int32, Int32, copyfile_flags_t) -> Int32

    // O bloqueio muda também o ctime. Ele deve suspender a escrita pendente,
    // sem levar a área a criar uma cópia de conflito.
    private func checkOriginal(_ info: stat, expected: Stamp) throws {
        try requireMutable(info)
        guard Stamp(info) == expected else { throw NoteError.changed }
    }

    // Uma recusa ao repetir o grupo não autoriza trocar o dono nem
    // conceder ao grupo da nova pasta mais acesso do que qualquer outra pessoa tem.
    static func modeForNewGroup(_ original: stat, owner: uid_t) throws -> mode_t {
        guard original.st_uid == owner else { throw NoteError.readOnly }
        return original.st_mode & (0o707 | ((original.st_mode & 0o007) << 3))
    }

    private func preserveMetadata(in parent: Directory, name: String, expected: Stamp,
                                  destination: Int32, copyAttributes: CopyAttributes) throws {
        let source = try parent.openFile(name)
        defer { try? source.close() }
        var original = stat()
        var written = stat()
        guard fstat(source.fileDescriptor, &original) == 0, fstat(destination, &written) == 0
        else { throw NoteError.system(errno) }
        try checkOriginal(original, expected: expected)

        // COPYFILE_STAT também copiaria uchg/schg se o Finder bloqueasse a
        // nota agora. Só a ACL e os atributos estendidos vêm de fcopyfile.
        let flags = copyfile_flags_t(COPYFILE_XATTR | COPYFILE_ACL)
        guard copyAttributes(source.fileDescriptor, destination, flags) == 0 else { throw NoteError.system(errno) }
        var mode = original.st_mode & 0o777
        if original.st_uid != written.st_uid || original.st_gid != written.st_gid,
           fchown(destination, original.st_uid, original.st_gid) != 0 {
            guard errno == EPERM else { throw NoteError.system(errno) }
            mode = try Self.modeForNewGroup(original, owner: written.st_uid)
        }
        guard fchmod(destination, mode) == 0 else { throw NoteError.system(errno) }
        let hints = original.st_flags & UInt32(UF_HIDDEN | UF_NODUMP)
        if hints != 0, fchflags(destination, written.st_flags | hints) != 0 { throw NoteError.system(errno) }

        var attributes = attrlist()
        attributes.bitmapcount = UInt16(ATTR_BIT_MAP_COUNT)
        attributes.commonattr = attrgroup_t(ATTR_CMN_CRTIME | ATTR_CMN_MODTIME)
        var times = [original.st_birthtimespec, written.st_mtimespec]
        let status = times.withUnsafeMutableBytes { bytes in
            fsetattrlist(destination, &attributes, bytes.baseAddress!, bytes.count, 0)
        }
        guard status == 0 else { throw NoteError.system(errno) }
        var copied = stat()
        guard fstat(destination, &copied) == 0, fstat(source.fileDescriptor, &original) == 0
        else { throw NoteError.system(errno) }
        try checkOriginal(original, expected: expected)
        guard copied.st_uid == original.st_uid, (copied.st_mode & 0o777) == mode else { throw NoteError.io }
    }

    // O temporário é irmão da nota e nunca aparece no inventário. Não há gravação
    // sobre o arquivo aberto. A troca atômica mantém o anterior até a conferência.
    func write(_ path: String, data: Data, expected: String?,
               copyAttributes: CopyAttributes = { fcopyfile($0, $1, nil, $2) }) throws -> String {
        guard data.count <= Self.limit else { throw NoteError.readOnly }
        guard String(data: data, encoding: .utf8) != nil else { throw NoteError.invalid }
        let note = try NotePath(path)
        let parent: Directory
        do { parent = try root().parent(of: note, create: expected == nil) }
        catch NoteError.missing { throw NoteError.changed }
        defer { withExtendedLifetime(parent) {} }
        let dir = parent.descriptor
        try parent.requireWritable()
        let previous = try expected.map { try match(parent, note.file, $0) }
        if let previous {
            guard previous.stamp.size <= Self.limit else { throw NoteError.readOnly }
        } else {
            var existing = stat()
            if fstatat(dir, note.file, &existing, AT_SYMLINK_NOFOLLOW) == 0 {
                try requireMutable(existing)
                throw NoteError.changed
            }
            guard errno == ENOENT else { throw NoteError.system(errno) }
        }
        var temporary = Self.savingName(size: data.count)
        let fd = openat(dir, temporary, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw NoteError.system(errno) }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var cleanup = true
        defer {
            try? output.close()
            if cleanup { _ = unlinkat(dir, temporary, 0) }
        }
        if flock(fd, LOCK_EX | LOCK_NB) != 0 && errno == EWOULDBLOCK { throw NoteError.changed }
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
        do { try output.write(contentsOf: data) }
        catch { throw NoteError.handle(error) }
        #endif
        let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        if let previous {
            try preserveMetadata(in: parent, name: note.file, expected: previous.stamp,
                                 destination: fd, copyAttributes: copyAttributes)
        }
        do { try output.synchronize() }
        catch { throw NoteError.handle(error) }
        guard try root().parent(of: note).identity == parent.identity else { throw NoteError.changed }
        if let previous {
            // Após a troca o antigo ocupa este nome. Ele pode ser menor que o
            // texto novo e precisa ser recuperável como uma nota inteira.
            let ready = ".saving-" + UUID().uuidString
            guard renameatx_np(dir, temporary, dir, ready, UInt32(RENAME_EXCL)) == 0
            else { throw NoteError.system(errno) }
            temporary = ready
            var current = stat()
            guard fstatat(dir, note.file, &current, AT_SYMLINK_NOFOLLOW) == 0
            else { throw NoteError.system(errno, otherwise: .changed) }
            try checkOriginal(current, expected: previous.stamp)
        }
        let flag = UInt32(previous == nil ? RENAME_EXCL : RENAME_SWAP)
        guard renameatx_np(dir, temporary, dir, note.file, flag) == 0 else {
            if errno == EEXIST || errno == ENOENT { throw NoteError.changed }
            throw NoteError.system(errno)
        }
        cleanup = false
        if let previous {
            // Uma edição externa entre a última leitura e a troca também fica protegida.
            do {
                try verifyMoved(parent, temporary, original: previous)
                guard unlinkat(dir, temporary, 0) == 0 else { throw NoteError.system(errno) }
            } catch {
                if (try? inspect(parent, note.file).hash) == digest,
                   renameatx_np(dir, temporary, dir, note.file, UInt32(RENAME_SWAP)) == 0 {
                    cleanup = true
                }
                throw error
            }
        }
        return digest
    }

    func move(_ path: String, to destination: String, expected: String) throws {
        let note = try NotePath(path)
        let target = try NotePath(destination)
        let from = try root().parent(of: note)
        try from.requireWritable()
        let before = try match(from, note.file, expected)
        let to = try root().parent(of: target, create: true)
        try to.requireWritable()
        guard try root().parent(of: note).identity == from.identity,
              try root().parent(of: target).identity == to.identity else { throw NoteError.changed }
        guard renameatx_np(from.descriptor, note.file, to.descriptor, target.file, UInt32(RENAME_EXCL)) == 0 else {
            if errno == EEXIST || errno == ENOENT { throw NoteError.changed }
            throw NoteError.system(errno)
        }
        do {
            try verifyMoved(to, target.file, original: before)
        } catch {
            _ = renameatx_np(to.descriptor, target.file, from.descriptor, note.file, UInt32(RENAME_EXCL))
            throw error
        }
    }

    func delete(_ path: String, expected: String) throws {
        let note = try NotePath(path)
        guard note.trashed else { throw NoteError.invalid }
        let parent = try root().parent(of: note)
        try parent.requireWritable()
        let before = try match(parent, note.file, expected)
        guard try root().parent(of: note).identity == parent.identity else { throw NoteError.changed }
        let hidden = ".deleting-" + UUID().uuidString
        guard renameatx_np(parent.descriptor, note.file, parent.descriptor, hidden, UInt32(RENAME_EXCL)) == 0
        else { throw NoteError.system(errno, otherwise: .changed) }
        do {
            try verifyMoved(parent, hidden, original: before)
            guard unlinkat(parent.descriptor, hidden, 0) == 0 else {
                throw NoteError.system(errno, otherwise: .changed)
            }
        } catch {
            _ = renameatx_np(parent.descriptor, hidden, parent.descriptor, note.file, UInt32(RENAME_EXCL))
            throw error
        }
    }
}
