import CryptoKit
import DadosLocais
import Darwin
import Foundation
import NoteFiles

struct RestoredData: Codable, Sendable {
    let previous: String?
    let notes: String?
    static let marker = "restore.json"

    static func read(_ directory: URL) throws -> Self? {
        let folder = try Folder(directory, privateMode: true)
        guard try folder.info(marker) != nil else { return nil }
        let file = try folder.openFile(marker)
        guard let bytes = try file.read(upToCount: 8192) else { throw BackupIssue.database }
        return try JSONDecoder().decode(Self.self, from: bytes)
    }
}

extension BackupBridge {
    // O banco e a escolha das notas pertencem à mesma geração a partir da
    // primeira restauração, inclusive quando a cópia não tinha pasta de notas.
    nonisolated package static func notesBase(directory: URL, legacy: URL) -> URL {
        var info = stat()
        let marker = directory.appendingPathComponent(RestoredData.marker)
        if lstat(marker.path, &info) != 0 && errno == ENOENT { return legacy }
        return directory
    }
}

enum RestoreStep: String, CaseIterable {
    case extracting, notesReady, beforeSwap, afterSwap
}

extension BackupEngine {
    private func futureBackups(_ url: URL?, using plan: RestorePlan, notes: NotesTree?) throws
        -> (SymmetricKey, Settings) {
        if let (storage, state) = try? configured() {
            // Não aposentar automaticamente nenhuma cópia anterior à troca.
            return (storage.key, Settings(destination: state.destination, confirmed: state.confirmed))
        }
        guard let url else { throw BackupIssue.noFolder }
        let grant = scoped && url.startAccessingSecurityScopedResource()
        defer { if grant { url.stopAccessingSecurityScopedResource() } }
        let target = try Folder(url)
        try check(target, notes: notes)
        let destination = try Destination(target, scoped: scoped)
        try destination.access(scoped: scoped) { folder, _ in try folder.validate() }
        return (plan.key, Settings(destination: destination, confirmed: true))
    }

    func install(_ plan: RestorePlan, confirmed token: UUID, notesParent: URL?, backupFolder: URL?,
                 oldNotes: NotesTree? = nil, checkpoint: (RestoreStep) -> Void = { _ in }) throws -> RestoredData {
        guard token == plan.token else { throw BackupIssue.confirmation }
        guard plan.counts.hasNotes == (notesParent != nil) else { throw BackupIssue.notes }
        try plan.validateSource()
        let parent = try Folder(directory.deletingLastPathComponent())
        let name = directory.lastPathComponent
        let existing = try parent.info(name)
        if let existing {
            guard existing.st_mode & S_IFMT == S_IFDIR, existing.st_uid == geteuid(),
                  existing.st_dev == parent.identity.device else { throw BackupIssue.database }
        }
        let (key, settings) = try futureBackups(backupFolder, using: plan, notes: oldNotes)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HHmmss"
        let stamp = formatter.string(from: Date()) + "-" + UUID().uuidString.lowercased()
        let previous = "Dados anteriores " + stamp
        let choice = notesParent.map { _ in "Notas recuperadas " + stamp }
        let receipt = RestoredData(previous: existing == nil ? nil : previous, notes: choice)

        let grant = scoped && notesParent?.startAccessingSecurityScopedResource() == true
        defer { if grant { notesParent?.stopAccessingSecurityScopedResource() } }
        let external = try notesParent.map { try Folder($0) }
        if let external { try check(external, notes: oldNotes) }
        let temp = ".restaurando-" + stamp
        let notesStage = try external?.createFolder(temp)
        let tree = notesStage.map(RestoredTree.init)
        let stage = try parent.createFolder(".dados-" + stamp)
        let store = try BackupStorage(stage.url, create: true, initialKey: key)
        try store.save(settings)
        do {
            try plan.extract(into: stage.url, tree: tree) { checkpoint(.extracting) }
            _ = try LocalDatabase(directory: stage.url)
        } catch let failure as FalhaDoBancoLocal {
            throw failure.semEspaco ? BackupIssue.full : .database
        } catch is LocalDatabase.Issue { throw BackupIssue.database }
        try tree?.finish()

        var restored: Folder?
        if let external, let notesStage, let choice {
            try external.validate()
            try notesStage.validate()
            try external.rename(temp, to: choice)
            let url = external.url.appendingPathComponent(choice, isDirectory: true)
            let folder = try Folder(url)
            guard folder.identity == notesStage.identity else { throw BackupIssue.changed }
            let selection: Data
            do { selection = try RestoredNotes.selection(url, scoped: scoped) }
            catch { throw BackupIssue.notes }
            try stage.store(selection, as: "notes-folder.json")
            restored = folder
        }
        checkpoint(.notesReady)
        try stage.store(JSONEncoder().encode(receipt), as: RestoredData.marker)
        try stage.validate()
        try parent.rename(stage.url.lastPathComponent, to: previous)
        checkpoint(.beforeSwap)
        try plan.validateSource()
        if let tree, let restored { try tree.verify(restored) }
        try parent.validate()
        guard let ready = try parent.info(previous), DiskID(ready) == stage.identity,
              try parent.info(name).map(DiskID.init) == existing.map(DiskID.init)
        else { throw BackupIssue.changed }
        // Único ponto de publicação. Não há operação que possa falhar depois
        // dele. A pasta que tinha o nome datado passa a conter os dados antigos.
        let flags = existing == nil ? UInt32(RENAME_EXCL) : UInt32(RENAME_SWAP)
        guard renameatx_np(parent.fd, previous, parent.fd, name, flags) == 0
        else { throw BackupIssue.system(errno) }
        checkpoint(.afterSwap)
        return receipt
    }
}
