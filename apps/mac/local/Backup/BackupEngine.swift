import CryptoKit
import DadosLocais
import Darwin
import Foundation

struct Receipt: Codable, Sendable {
    let id: UUID
    let date: Int64
    let bytes: Int64
    let file: DiskID
    let digest: Data
    let includesNotes: Bool

    var name: String { "backup-\(id.uuidString.lowercased()).msbackup" }
    var instant: Date { Date(timeIntervalSince1970: Double(date) / 1000) }

    func matches(_ info: stat) -> Bool {
        // O volume da pasta já foi conferido por Destination.
        info.st_mode & S_IFMT == S_IFREG && info.st_nlink == 1 && info.st_size == bytes &&
            file.matches(DiskID(info), sameVolume: true)
    }

    func verified(in folder: Folder, key: SymmetricKey, reserved: String? = nil) -> Bool {
        let path = reserved ?? name
        do {
            guard let info = try folder.info(path), matches(info) else { return false }
            let input = try folder.openFile(path)
            defer { try? input.close() }
            guard matches(try Folder.details(input)) else { return false }
            guard try ArchiveReader.verify(input, id: id, key: key) == digest,
                  let end = try folder.info(path) else { return false }
            return NotesTree.Mark(end) == NotesTree.Mark(info)
        } catch { return false }
    }

    // Nunca escolher para remoção por extensão, nome ou data do Finder.
    // Reservar o nome e conferir de novo antes de desvincular a entrada.
    func retire(in folder: Folder, key: SymmetricKey, published: () -> Bool) -> Bool {
        let reserved = ".retiring-\(UUID().uuidString)"
        do {
            try folder.validate()
            guard let info = try folder.info(name), matches(info) else { return false }
            try folder.rename(name, to: reserved)
            guard verified(in: folder, key: key, reserved: reserved),
                  published(), let actual = try? folder.info(reserved), matches(actual),
                  actual.st_dev == info.st_dev, unlinkat(folder.fd, reserved, 0) == 0 else {
                try? folder.rename(reserved, to: name)
                return false
            }
            return true
        } catch { return false }
    }
}

// Recibo privado, gravado antes do primeiro bloco. O nome sozinho nunca
// comprova a origem de um arquivo na pasta compartilhada com a pessoa.
struct BackupDraft: Codable, Sendable {
    let id: UUID
    let date: Int64
    let file: DiskID
    var name: String { ".backup-\(id.uuidString).part" }

    var reserved: String { ".retiring-\(id.uuidString)" }

    private func authentic(_ path: String, in folder: Folder, key: SymmetricKey) throws -> Bool {
        guard let info = try folder.info(path), file.matches(DiskID(info), sameVolume: true),
              info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 else { return false }
        let input = try folder.openFile(path)
        defer { try? input.close() }
        guard NotesTree.Mark(try Folder.details(input)) == NotesTree.Mark(info),
              ArchiveReader.authenticDraft(input, id: id, date: date, key: key),
              let end = try folder.info(path) else { return false }
        return NotesTree.Mark(end) == NotesTree.Mark(info)
    }

    func collect(in folder: Folder, key: SymmetricKey, newer: Receipt, published: () -> Bool) -> Bool {
        do {
            let original = try folder.info(name) != nil
            if !original, try folder.info(reserved) == nil { return true }
            guard date < newer.date, id != newer.id else { return false }
            if original {
                guard try authentic(name, in: folder, key: key), published() else { return false }
                try folder.rename(name, to: reserved)
            }
            // Mesmo se alguém trocou a entrada durante a reserva, o arquivo
            // movido só sai depois de nova autenticação, agora no nome privado.
            var removed = false
            defer { if original && !removed { try? folder.rename(reserved, to: name) } }
            guard try authentic(reserved, in: folder, key: key), published(),
                  let last = try folder.info(reserved), last.st_nlink == 1,
                  file.matches(DiskID(last), sameVolume: true) else { return false }
            removed = unlinkat(folder.fd, reserved, 0) == 0
            return removed
        } catch { return false }
    }
}

struct Settings: Codable, Sendable {
    var destination: Destination
    var confirmed = false
    var receipts: [Receipt] = []
    var drafts: [BackupDraft]?
    var last: Receipt? { receipts.first }

    static func retained(_ ordered: [Receipt], calendar: Calendar) -> Set<UUID> {
        var days = Set<Date>()
        var weeks = Set<Date>()
        var keep = Set<UUID>()
        for item in ordered {
            let day = calendar.startOfDay(for: item.instant)
            if days.contains(day) { continue }
            if days.count < 7 {
                days.insert(day)
                keep.insert(item.id)
            } else if weeks.count < 4, let week = calendar.dateInterval(of: .weekOfYear, for: day)?.start,
                      weeks.insert(week).inserted {
                keep.insert(item.id)
            }
        }
        return keep
    }
}

struct BackupEngine: Sendable {
    let directory: URL
    var scoped = true
    var calendar: Calendar = .current

    func configure(_ url: URL, notes: NotesTree?) throws {
        let grant = scoped && url.startAccessingSecurityScopedResource()
        defer { if grant { url.stopAccessingSecurityScopedResource() } }
        let target = try Folder(url)
        try check(target, notes: notes)
        let destination = try Destination(target, scoped: scoped)
        try destination.access(scoped: scoped) { restored, _ in try restored.validate() }
        let store = try BackupStorage(directory, create: true)
        let lock = try store.lock()
        defer { try? lock.close() }
        var state = try store.load() ?? Settings(destination: destination)
        if !state.destination.matches(target) {
            state.receipts = []
            state.drafts = nil
        }
        state.destination = destination
        try store.save(state)
    }

    func check(_ target: Folder, notes: NotesTree?) throws {
        func contains(_ parent: URL, _ child: URL) -> Bool {
            let path = parent.resolvingSymlinksInPath().standardizedFileURL.pathComponents
            return child.resolvingSymlinksInPath().standardizedFileURL.pathComponents.starts(with: path) {
                $0.caseInsensitiveCompare($1) == .orderedSame
            }
        }
        guard !contains(directory, target.url) else { throw BackupIssue.overlap }
        if let notes {
            guard !contains(notes.url, target.url), !contains(notes.url, directory),
                  !contains(directory, notes.url) else { throw BackupIssue.overlap }
        }
        try target.validate()
    }

    func configured() throws -> (BackupStorage, Settings) {
        let store = try BackupStorage(directory, create: false)
        guard let settings = try store.load() else { throw BackupIssue.noFolder }
        return (store, settings)
    }

    func confirm(_ input: String) throws {
        let store = try BackupStorage(directory, create: false)
        let lock = try store.lock()
        defer { try? lock.close() }
        guard var state = try store.load() else { throw BackupIssue.noFolder }
        guard try Recovery.parse(input) == store.key else { throw BackupIssue.key }
        state.confirmed = true
        try store.save(state)
    }

    func list() throws -> [Receipt] {
        let (store, state) = try configured()
        return try state.destination.access(scoped: scoped) { target, _ in
            state.receipts.filter { $0.verified(in: target, key: store.key) }
        }
    }

    func due(_ now: Date) throws -> Bool {
        let (_, state) = try configured()
        return state.last.map { !calendar.isDate($0.instant, inSameDayAs: now) } ?? true
    }

    // O relógio e a interrupção entram por parâmetro para exercitar a mesma publicação.
    @discardableResult
    func run(now: Date, notes: NotesTree?, automatic: Bool = false,
             beforeVerification: (Folder, String) throws -> Void = { _, _ in }) throws -> Receipt {
        let store = try BackupStorage(directory, create: false)
        let lock = try store.lock()
        defer { try? lock.close() }
        guard var state = try store.load() else { throw BackupIssue.noFolder }
        if automatic, let last = state.last, calendar.isDate(last.instant, inSameDayAs: now) { return last }
        if state.receipts.contains(where: \.includesNotes), notes == nil { throw BackupIssue.notes }
        let destination = state.destination
        return try destination.access(scoped: scoped) { target, stale in
            try check(target, notes: notes)
            if stale { state.destination = try Destination(target, scoped: scoped) }
            let id = UUID()
            let date = Int64(now.timeIntervalSince1970 * 1000)
            let temp = ".backup-\(id.uuidString).part"
            let excluded = [store.folder.identity, target.identity]
            let initial = try notes?.scan(excluding: excluded)
            let file = try target.openFile(temp, create: true)
            let identity = DiskID(try Folder.details(file))
            defer { target.remove(temp, matching: identity) }
            let draft = BackupDraft(id: id, date: date, file: identity)
            // Falhas normais já fecharam e removeram seus provisórios. Não
            // acumule um recibo por tentativa quando o destino ficar cheio.
            state.drafts?.removeAll { old in
                do {
                    if try target.info(old.name) != nil { return false }
                    return try target.info(old.reserved) == nil
                } catch { return false }
            }
            state.drafts = (state.drafts ?? []) + [draft]
            try store.save(state)
            let writer = try ArchiveWriter(file, id: id, date: date, key: store.key)
            do {
                #if PROVA_LOCAL
                var written = 0
                #endif
                try LocalSnapshot.read(directory: directory) { table, name, bytes in
                    try writer.row(table: table, id: name, data: bytes)
                    #if PROVA_LOCAL
                    written += 1
                    if written == 5000 && CommandLine.arguments.dropFirst().first == "backupStop" {
                        try file.synchronize()
                        _ = kill(getpid(), SIGKILL)
                    }
                    #endif
                }
            } catch let error as FalhaDoBancoLocal {
                throw error.semEspaco ? BackupIssue.full : .database
            } catch is CryptoKitError {
                throw BackupIssue.database
            } catch is LocalDatabase.Issue {
                throw BackupIssue.database
            }
            if let notes {
                guard try notes.scan(excluding: excluded, into: writer) == initial,
                      try notes.scan(excluding: excluded) == initial else { throw BackupIssue.changed }
            }
            let digest = try writer.finish()
            try beforeVerification(target, temp)
            let input = try target.openFile(temp)
            defer { try? input.close() }
            let info = try Folder.details(input)
            guard DiskID(info) == identity,
                  try RestorePlan.inspect(input, id: id, key: store.key).digest == digest,
                  let current = try target.info(temp), NotesTree.Mark(info) == NotesTree.Mark(current)
            else { throw BackupIssue.invalid }
            try target.validate()
            let fresh = Receipt(id: id, date: date, bytes: info.st_size, file: identity,
                                digest: digest, includesNotes: notes != nil)
            try target.rename(temp, to: fresh.name)
            guard let published = try target.info(fresh.name), fresh.matches(published) else { throw BackupIssue.invalid }
            state.drafts?.removeAll { $0.id == id }
            state.receipts.insert(fresh, at: 0)
            try store.save(state)

            // A publicação já terminou. Sem catálogo durável, volume estável e
            // conteúdo conferido não há limpeza. Falhas de limpeza deixam sobras.
            let keep = Settings.retained(state.receipts, calendar: calendar)
            if state.drafts?.isEmpty == false || keep.count < state.receipts.count {
                state.collect(in: target, key: store.key, calendar: calendar)
                try? store.save(state)
            }
            return fresh
        }
    }
}

extension Settings {
    mutating func collect(in folder: Folder, key: SymmetricKey, calendar: Calendar) {
        guard let fresh = last, let info = try? folder.info(fresh.name),
              fresh.verified(in: folder, key: key) else { return }
        let mark = NotesTree.Mark(info)
        func published() -> Bool {
            guard (try? folder.validate()) != nil, let current = try? folder.info(fresh.name),
                  fresh.matches(current) else { return false }
            return NotesTree.Mark(current) == mark
        }
        guard published() else { return }
        drafts?.removeAll { $0.collect(in: folder, key: key, newer: fresh, published: published) }

        // Em uma queda entre a reserva e o unlink, o nome aleatório antigo
        // não estava no catálogo. Só o mesmo arquivo, com recibo completo,
        // pode retomar a retenção. Nenhum nome fornecido pela página.
        var reservations: [UUID: String] = [:]
        let missing = receipts.filter { (try? folder.info($0.name)) == nil && $0.date < fresh.date }
        if !missing.isEmpty, let names = try? FileManager.default.contentsOfDirectory(atPath: folder.url.path) {
            for name in names where name.hasPrefix(".retiring-") {
                guard let token = UUID(uuidString: String(name.dropFirst(".retiring-".count))),
                      name == ".retiring-" + token.uuidString,
                      let info = try? folder.info(name),
                      let old = missing.first(where: { $0.matches(info) }),
                      old.verified(in: folder, key: key, reserved: name) else { continue }
                reservations[old.id] = name
            }
        }
        let valid = receipts.filter { reservations[$0.id] != nil || $0.verified(in: folder, key: key) }
        guard valid.first?.id == fresh.id else { return }
        let retained = Self.retained(valid, calendar: calendar)
        var removed = Set<UUID>()
        for old in valid where !retained.contains(old.id) && old.date < fresh.date {
            guard published() else { break }
            if let name = reservations[old.id] {
                // A renomeação exclusiva impede substituir um vizinho.
                guard (try? folder.validate()) != nil,
                      (try? folder.rename(name, to: old.name)) != nil else { continue }
            }
            if old.retire(in: folder, key: key, published: published) { removed.insert(old.id) }
        }
        receipts.removeAll { removed.contains($0.id) }
    }
}
