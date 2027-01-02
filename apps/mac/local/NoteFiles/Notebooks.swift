import Darwin
import Foundation

extension NoteFolder {
    func createFolder(_ name: String) throws {
        guard NotePath.accepts(name) else { throw NoteError.invalid }
        let base = try root()
        defer { withExtendedLifetime(base) {} }
        guard mkdirat(base.descriptor, name, 0o700) == 0 else {
            throw errno == EEXIST ? NoteError.changed : NoteError.system(errno)
        }
    }

    // O app cria cadernos na raiz. Em uma árvore importada também pode renomear
    // ou remover uma subpasta existente, mas não mover uma pasta para outro pai.
    private func locate(_ path: String) throws -> (Directory, String, Directory) {
        let names = path.utf8.split(separator: 47, omittingEmptySubsequences: false)
            .map { String(decoding: $0, as: UTF8.self) }
        guard path.utf8.count <= 1023, let name = names.last, names.allSatisfy(NotePath.accepts)
        else { throw NoteError.invalid }
        var parent = try root()
        for part in names.dropLast() {
            let child = try withExtendedLifetime(parent) {
                try Directory(parent: parent.descriptor, name: part)
            }
            guard child.identity.volume == identity.volume else { throw NoteError.invalid }
            parent = child
        }
        let folder = try Directory(parent: parent.descriptor, name: name)
        guard folder.identity.volume == identity.volume else { throw NoteError.invalid }
        return (parent, name, folder)
    }

    func renameFolder(_ path: String, to newName: String) throws {
        guard NotePath.accepts(newName) else { throw NoteError.invalid }
        let (parent, name, folder) = try locate(path)
        defer { withExtendedLifetime((parent, folder)) {} }
        guard path.utf8.count - name.utf8.count + newName.utf8.count <= 1023 else { throw NoteError.invalid }
        let fd = parent.descriptor
        guard renameatx_np(fd, name, fd, newName, UInt32(RENAME_EXCL)) == 0 else {
            if errno == EEXIST || errno == ENOTEMPTY || errno == ENOENT { throw NoteError.changed }
            throw NoteError.system(errno)
        }
        do {
            guard try Directory(parent: fd, name: newName).identity == folder.identity else { throw NoteError.changed }
        } catch {
            _ = renameatx_np(fd, newName, fd, name, UInt32(RENAME_EXCL))
            throw error as? NoteError == .readOnly ? NoteError.readOnly : NoteError.changed
        }
    }

    func removeFolder(_ path: String) throws {
        let (parent, name, folder) = try locate(path)
        defer { withExtendedLifetime((parent, folder)) {} }
        try parent.requireWritable()
        try recover(prefix: path + "/", removing: folder)
        let entries = try folder.entries(forRemoval: true)
        guard try locate(path).2.identity == folder.identity else { throw NoteError.changed }
        if let (metadata, info) = entries.first {
            let handle = try folder.openFile(metadata)
            defer { try? handle.close() }
            var checked = stat()
            guard fstat(handle.fileDescriptor, &checked) == 0 else { throw NoteError.system(errno) }
            guard FileIdentity(checked) == FileIdentity(info) else { throw NoteError.changed }
            guard unlinkat(folder.descriptor, metadata, 0) == 0 else { throw NoteError.system(errno) }
        }
        // Jamais remover recursivamente. Se algo apareceu, o próprio sistema recusa.
        guard unlinkat(parent.descriptor, name, AT_REMOVEDIR) == 0 else {
            throw errno == ENOTEMPTY || errno == EEXIST ? NoteError.invalid : NoteError.system(errno)
        }
    }

    func openOutside(_ path: String, using open: (URL) -> Bool) throws {
        let note = try NotePath(path)
        let parent = try root().parent(of: note)
        let handle = try parent.openFile(note.file)
        defer { try? handle.close() }
        let file = url.appendingPathComponent(path, isDirectory: false)
        var opened = stat()
        var current = stat()
        guard fstat(handle.fileDescriptor, &opened) == 0,
              try root().parent(of: note).identity == parent.identity,
              lstat(file.path, &current) == 0, FileIdentity(current) == FileIdentity(opened)
        else { throw NoteError.changed }
        guard open(file) else { throw NoteError.io }
    }
}
