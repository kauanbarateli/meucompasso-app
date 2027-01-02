#if PROVA_LOCAL
import CryptoKit
import DadosLocais
import Darwin
import Foundation

// Somente no binário de prova. O processo de destino só recebe o arquivo e a
// chave sintética. A verificação independente relê a cópia e a nova geração.
package enum RestoreBenchmark {
    package static func run(_ mode: String) throws {
        guard Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { exit(64) }
        let root = support.appendingPathComponent("ensaio-recuperar", isDirectory: true)
        let transfer = root.appendingPathComponent("transferida.msbackup")
        let code = root.appendingPathComponent("anotacao")
        if mode == "restoreSeed" {
            try BackupBenchmark.run("backupSeed")
            let source = support.appendingPathComponent("ensaio-copia", isDirectory: true)
            let original = BackupEngine(directory: source.appendingPathComponent("Dados"), scoped: false)
            let storage = try original.configured().0
            guard let item = try original.list().first, mkdir(root.path, 0o700) == 0 else { exit(65) }
            try FileManager.default.copyItem(at: source.appendingPathComponent("Disco/" + item.name), to: transfer)
            try Folder(root).store(Data(Recovery.text(storage.key).utf8), as: "anotacao")
            return
        }
        let input = try String(contentsOf: code, encoding: .utf8)
        let plan = try RestorePlan(url: transfer, code: input, scoped: false)
        guard plan.counts.tasks == 10_000, plan.counts.files == 1000, plan.counts.markdown == 1000
        else { exit(66) }
        let photos = Bundle.main.url(forResource: "sintetica", withExtension: "jpg") != nil
        guard plan.counts.photos == (photos ? 1 : 0) else { exit(82) }
        let trial = root.appendingPathComponent("Destino", isDirectory: true)
        let live = trial.appendingPathComponent("Dados", isDirectory: true)
        let backup = trial.appendingPathComponent("Disco", isDirectory: true)
        let engine = BackupEngine(directory: live, scoped: false)
        if mode == "restoreClean" {
            guard mkdir(trial.path, 0o700) == 0, mkdir(backup.path, 0o700) == 0 else { exit(67) }
            let receipt = try engine.install(plan, confirmed: plan.token, notesParent: trial, backupFolder: backup)
            guard receipt.previous == nil else { exit(68) }
            return
        }
        if mode == "restoreCheck" {
            try verify(engine, plan: plan, transfer: transfer)
            let receipt = try RestoredData.read(live)
            guard let folder = receipt?.notes else { exit(70) }
            let notes = try Folder(trial.appendingPathComponent(folder))
            let tree = NotesTree((notes.url, notes.handle))
            let next = try engine.run(now: Date(), notes: tree, automatic: true)
            guard try engine.list().first?.id == next.id else { exit(71) }
            print("MS94 10000 1000 arquivos-iguais diaria")
            return
        }
        let interrupted = root.appendingPathComponent("Interrupcao", isDirectory: true)
        let current = interrupted.appendingPathComponent("Dados", isDirectory: true)
        let other = BackupEngine(directory: current, scoped: false)
        if mode == "restoreOld" {
            let db = try LocalDatabase(directory: current)
            if photos {
                let old = try BackupBenchmark.samplePhoto()
                try db.replacePhoto(.panel, previous: nil, with: old)
                try Folder(current).store(Data(old.id.uuidString.utf8), as: "foto-anterior")
            }
            try Folder(current).store(Data([42]), as: "antigo")
            try other.configure(backup, notes: nil)
            return
        }
        if let point = RestoreStep(rawValue: String(mode.dropFirst("restore-".count))) {
            _ = try other.install(plan, confirmed: plan.token, notesParent: interrupted, backupFolder: nil) {
                if $0 == point { _ = kill(getpid(), SIGKILL) }
            }
            exit(72)
        }
        if mode == "restoreOldCheck" {
            _ = try LocalDatabase(directory: current)
            var rows = 0
            try LocalSnapshot.read(directory: current) { _, _, _ in rows += 1 }
            if photos { try checkOld(current) }
            guard rows == (photos ? 4 : 2), try RestoredData.read(current) == nil,
                  try Data(contentsOf: current.appendingPathComponent("antigo")) == Data([42]),
                  try Folder(current).info("notes-folder.json") == nil else { exit(73) }
            return
        }
        guard mode == "restoreNewCheck", let previous = try RestoredData.read(current)?.previous else { exit(74) }
        let saved = interrupted.appendingPathComponent(previous)
        guard try Data(contentsOf: saved.appendingPathComponent("antigo")) == Data([42]) else { exit(75) }
        _ = try LocalDatabase(directory: saved)
        if photos { try checkOld(saved) }
        try verify(other, plan: plan, transfer: transfer)
        if photos { print("MS94 fotos conferidas antes e depois da troca") }
        print("MS94 4 interrupcoes 3 antigas 1 nova")
    }

    private static func checkOld(_ url: URL) throws {
        let db = try LocalDatabase(directory: url)
        guard let id = try db.photoID(.panel), try db.photoBytes(id) != nil,
              try Data(contentsOf: url.appendingPathComponent("foto-anterior")) == Data(id.uuidString.utf8)
        else { exit(83) }
    }

    private static func verify(_ engine: BackupEngine, plan: RestorePlan, transfer: URL) throws {
        let directory = engine.directory
        _ = try LocalDatabase(directory: directory)
        let marker = try Data(contentsOf: directory.appendingPathComponent("notes-folder.json"))
        guard let fields = try JSONSerialization.jsonObject(with: marker) as? [String: Any],
              let path = fields["path"] as? String, let name = try RestoredData.read(directory)?.notes,
              URL(fileURLWithPath: path).lastPathComponent == name else { exit(76) }
        let notes = URL(fileURLWithPath: path, isDirectory: true)
        var rows: [String: Data] = [:]
        try LocalSnapshot.read(directory: directory) { _, id, value in rows[id] = value }
        guard rows.count == 10_002 + 2 * plan.counts.photos, try FileManager.default.contentsOfDirectory(atPath: path).count == 1_000
        else { exit(77) }
        let input = try FileHandle(forReadingFrom: transfer)
        try ArchiveReader.verify(input, id: plan.header.id, key: plan.key) { entry, block in
            switch entry.kind {
            case .records, .local_photos:
                guard let row = rows[entry.name], row.starts(with: block) else { exit(78) }
                if block.count == row.count { rows.removeValue(forKey: entry.name) }
                else { rows[entry.name] = row.dropFirst(block.count) }
            case .file:
                guard try Data(contentsOf: notes.appendingPathComponent(entry.name)) == block else { exit(79) }
            case .notes: break
            default: exit(80)
            }
        }
        guard rows.isEmpty else { exit(81) }
    }
}
#endif
