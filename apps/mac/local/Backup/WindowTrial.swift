#if PROVA_LOCAL
import DadosLocais
import Foundation
import NoteFiles

// Pasta interna e foto sintética. A janela usa os mesmos pedidos, banco,
// permissões de escrita e troca do produto. Só os painéis nativos são dispensados.
package enum WindowTrial {
    package static var enabled: Bool {
        Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true &&
            CommandLine.arguments[1].hasPrefix("photoStart-")
    }

    package static func synthetic() throws -> String {
        guard enabled, CommandLine.arguments[1] == "photoStart-restore-recover",
             let id = Bundle.main.bundleIdentifier,
             let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return "" }
        let source = base.appendingPathComponent(id + ".school.dados", isDirectory: true)
        return Recovery.text(try BackupEngine(directory: source, scoped: false).configured().0.key)
    }

    static func root(_ directory: URL) -> URL {
        directory.deletingLastPathComponent().appendingPathComponent("ensaio-janela", isDirectory: true)
    }

    static func file(_ directory: URL) throws -> URL {
        let disk = root(directory).appendingPathComponent("Primeiro", isDirectory: true)
        let files = try FileManager.default.contentsOfDirectory(at: disk, includingPropertiesForKeys: nil)
        guard files.count == 1, let url = files.first, url.pathExtension == "msbackup"
        else { throw BackupIssue.invalid }
        return url
    }

    package static func prepare(_ directory: URL) throws {
        guard enabled else { return }
        let base = root(directory)
        let initial = base.appendingPathComponent("Notas", isDirectory: true)
        let note = initial.appendingPathComponent("Oficina.md")
        let text = Data("# Oficina".utf8)
        let after = Data("# Alterada".utf8)
        let db = try LocalDatabase(directory: directory)
        if CommandLine.arguments[1].hasPrefix("photoStart-") {
            for name in ["Primeiro","Segundo"] {
                try FileManager.default.createDirectory(at: base.appendingPathComponent(name), withIntermediateDirectories: true)
            }
            if CommandLine.arguments[1] == "photoStart-restore-recover" {
                var broken = try Data(contentsOf: file(directory))
                broken[broken.count - 1] ^= 1
                try broken.write(to: base.appendingPathComponent("danificada.msbackup"), options: .withoutOverwriting)
            }
            return
        }
        switch CommandLine.arguments[1] {
        case "backupUI", "backupUILibraryCreate":
            for name in ["Notas", "Primeiro", "Segundo"] {
                try FileManager.default.createDirectory(at: base.appendingPathComponent(name), withIntermediateDirectories: true)
            }
            try text.write(to: note, options: .withoutOverwriting)
            try RestoredNotes.selection(initial, scoped: false).write(
                to: directory.deletingLastPathComponent().appendingPathComponent("notes-folder.json"),
                options: .withoutOverwriting)
            if CommandLine.arguments[1] == "backupUI" {
                try db.replacePhoto(.panel, previous: nil, with: BackupBenchmark.samplePhoto())
            }
        case "backupUILibraryRead", "backupUILibraryCopy", "backupUILibraryPurge":
            guard try db.bookPhotos().count == 1, try db.cover(731) != nil else { throw BackupIssue.changed }
        case "backupUILibraryRestore":
            guard try db.bookPhotos().isEmpty else { throw BackupIssue.changed }
        case "backupUILibraryReopen":
            guard let previous = try RestoredData.read(directory)?.previous,
                  let owner = try db.bookPhotos().keys.first, let id = UUID(uuidString: owner),
                  let image = try db.photoID(.book(id)), let bytes = try db.photoBytes(image),
                  let cover = try db.cover(731), !bytes.isEmpty, !cover.isEmpty, bytes != cover
            else { throw BackupIssue.changed }
            let prior = directory.deletingLastPathComponent().appendingPathComponent(previous)
            let old = try LocalDatabase(directory: prior)
            guard try old.photoBytes(image) == nil, try old.photoID(.book(id)) == nil else { throw BackupIssue.changed }
            let url = try file(directory)
            let key = try BackupEngine(directory: directory, scoped: false).configured().0.key
            let plan = try RestorePlan(url: url, code: Recovery.text(key), scoped: false)
            var images: [String: Data] = [:]
            try ArchiveReader.verify(FileHandle(forReadingFrom: url), id: plan.header.id, key: key) { item, block in
                if item.kind == .local_photos { images[item.name, default: Data()].append(block) }
            }
            guard images[image.uuidString.lowercased()] == bytes, images.values.contains(cover)
            else { throw BackupIssue.changed }
        case "backupUIRestore":
            let engine = BackupEngine(directory: directory, scoped: false)
            guard try engine.list().isEmpty, let id = try db.photoID(.panel) else { throw BackupIssue.changed }
            if CommandLine.arguments.last == "cuAudit" {
                let url = try file(directory)
                let key = try engine.configured().0.key
                let plan = try RestorePlan(url: url, code: Recovery.text(key), scoped: false)
                let forbidden = Data("Fixture_".utf8)
                var records = Data(), archived = Data()
                try LocalSnapshot.read(directory: directory) { _, name, data in
                    records.append(Data(name.utf8))
                    records.append(data)
                }
                try ArchiveReader.verify(FileHandle(forReadingFrom: url), id: plan.header.id, key: key) { item, block in
                    archived.append(Data(item.name.utf8))
                    archived.append(block)
                }
                for bytes in [records, archived] {
                    guard bytes.range(of: forbidden) == nil,
                          bytes.range(of: Data("copia.clickup_tarefa~".utf8)) != nil,
                          bytes.range(of: Data("copia.clickup_operacao~".utf8)) != nil else { throw BackupIssue.changed }
                }
                print("Banco e cópia abertos sem marcador")
                fflush(nil)
            }
            var broken = try Data(contentsOf: file(directory))
            broken[broken.count - 1] ^= 1
            try broken.write(to: base.appendingPathComponent("danificada.msbackup"), options: .withoutOverwriting)
            try after.write(to: note)
            try db.replacePhoto(.panel, previous: id, with: nil)
        case "backupUIReopen":
            guard let receipt = try RestoredData.read(directory), let previous = receipt.previous,
                  let folder = receipt.notes, try Data(contentsOf: note) == after,
                  try Data(contentsOf: base.appendingPathComponent(folder + "/Oficina.md")) == text,
                  let id = try db.photoID(.panel), let bytes = try db.photoBytes(id)
            else { throw BackupIssue.changed }
            let prior = directory.deletingLastPathComponent().appendingPathComponent(previous)
            guard try LocalDatabase(directory: prior).photoID(.panel) == nil else { throw BackupIssue.changed }
            let key = try BackupEngine(directory: directory, scoped: false).configured().0.key
            let url = try file(directory)
            let plan = try RestorePlan(url: url, code: Recovery.text(key), scoped: false)
            guard plan.counts.tasks > 0, plan.counts.photos == 1, plan.counts.markdown == 1
            else { throw BackupIssue.invalid }
            var photo = Data(), tasks = [String: Data]()
            try LocalSnapshot.read(directory: directory) { _, name, data in
                if name.hasPrefix("copia.tarefa~") { tasks[name] = data }
            }
            try ArchiveReader.verify(FileHandle(forReadingFrom: url), id: plan.header.id, key: key) { item, block in
                if item.kind == .local_photos && item.name == id.uuidString.lowercased() { photo.append(block) }
                if item.kind == .records && item.name.hasPrefix("copia.tarefa~") {
                    guard tasks.removeValue(forKey: item.name) == block else { throw BackupIssue.changed }
                }
            }
            guard photo == bytes, tasks.isEmpty else { throw BackupIssue.changed }
        default: throw BackupIssue.invalid
        }
    }
}
#endif
