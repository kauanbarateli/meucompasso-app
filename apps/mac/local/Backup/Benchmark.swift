#if PROVA_LOCAL
import DadosLocais
import ShellKit
import Foundation

// Processo isolado da montagem de prova, sem receber pasta ou chave por argumento.
package enum BackupBenchmark {
    package static func samplePhoto() throws -> LocalPhoto {
        guard let source = Bundle.main.url(forResource: "sintetica", withExtension: "jpg")
        else { throw BackupIssue.missing }
        let request = try PhotoRequest(["contract": Ponte.contrato, "type": "fotos", "purpose": "capa_projeto",
            "owner_id": UUID().uuidString.lowercased(), "action": "recortar",
            "selection_id": UUID().uuidString.lowercased(), "x": 0, "y": 0, "width": 1, "height": 1])
        guard case .crop(_, let crop) = request.action else { throw BackupIssue.invalid }
        return try PhotoSelection(url: source, slot: request.slot).crop(crop)
    }

    package static func run(_ mode: String) throws {
        guard Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
              let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        else { exit(64) }
        let root = base.appendingPathComponent("ensaio-copia", isDirectory: true)
        let live = root.appendingPathComponent("Dados", isDirectory: true)
        let notes = root.appendingPathComponent("Notas", isDirectory: true)
        let target = root.appendingPathComponent("Disco", isDirectory: true)
        let engine = BackupEngine(directory: live, scoped: false)
        if mode == "backupSeed" {
            let db = try LocalDatabase(directory: live)
            for url in [notes, target] {
                try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
            }
            let page = try JSONSerialization.jsonObject(with: db.read(after: nil, revision: nil))
            guard var revision = (page as? [String: Any])?["revisao"] as? String else { exit(65) }
            for batch in 0..<20 {
                var rows = [[String: Any]]()
                for index in 0..<500 {
                    let id = UUID().uuidString.lowercased()
                    let fields = ["title": "Preparar o roteiro \(500 * batch + index)", "status": "open",
                                  "description": String(repeating: "Página de ensaio. ", count: 10)]
                    let value: [String: Any] = ["type": "tarefa", "entity_id": id, "version": 1, "fields": fields]
                    rows.append(["tipo": "gravar", "id": "copia.tarefa~" + id, "valor": value])
                }
                let result = try db.write(JSONSerialization.data(withJSONObject: rows), revision: revision)
                guard let next = try JSONSerialization.jsonObject(with: result) as? [String: String],
                      let updated = next["revisao"] else { exit(65) }
                revision = updated
            }
            if Bundle.main.url(forResource: "sintetica", withExtension: "jpg") != nil {
                try db.replacePhoto(.project(UUID()), previous: nil, with: samplePhoto())
            }
            for index in 0..<1000 {
                let note = "# Roteiro \(index)\n\n" + String(repeating: "Ensaio de leitura.\n", count: 100)
                try Data(note.utf8).write(to: notes.appendingPathComponent("\(index).md"))
            }
            try engine.configure(target, notes: NotesTree((notes, try Folder(notes).handle)))
        }
        if mode == "backupCheck" {
            let items = try engine.list()
            guard items.count == 1, let item = items.first else { exit(66) }
            let input = try FileHandle(forReadingFrom: target.appendingPathComponent(item.name))
            var tasks = 0, files = 0
            try ArchiveReader.verify(input, id: item.id, key: engine.configured().0.key) { entry, _ in
                if entry.kind == .records && entry.name.hasPrefix("copia.tarefa~") { tasks += 1 }
                if entry.kind == .file { files += 1 }
            }
            guard tasks == 10_000, files == 1_000,
                  try FileManager.default.contentsOfDirectory(atPath: target.path).contains(where: { $0.hasSuffix(".part") })
            else { exit(67) }
            let next = try engine.run(now: Date().addingTimeInterval(1), notes: NotesTree((notes, try Folder(notes).handle)))
            guard try engine.list().first?.id == next.id,
                  try !FileManager.default.contentsOfDirectory(atPath: target.path).contains(where: { $0.hasSuffix(".part") })
            else { exit(69) }
            print("OK cópia após interrupção")
            return
        }
        let tree = NotesTree((notes, try Folder(notes).handle))
        let start = DispatchTime.now().uptimeNanoseconds
        let saved = try engine.run(now: Date(), notes: tree)
        let ms = (DispatchTime.now().uptimeNanoseconds - start) / 1_000_000
        guard mode == "backupSeed" else { exit(68) }
        print("MS93 10000 1000 \(ms) \(saved.bytes)")
    }
}
#endif
