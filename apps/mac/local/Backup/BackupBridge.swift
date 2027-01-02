import AppKit
import NoteFiles
import ShellKit

enum BackupRequest: Sendable {
    case state, choose, run, list, show, confirm(String), preview(String), restore(UUID)

    init(_ fields: [String: Any]) throws {
        guard fields["contract"] as? String == Ponte.contrato,
              fields["type"] as? String == "copiaLocal",
              let action = fields["action"] as? String else { throw BackupIssue.invalid }
        if action == "confirmarChave" || action == "conferir" {
            guard fields.count == 4, let input = fields["chave"] as? String,
                  input.utf8.count <= 128 else { throw BackupIssue.key }
            self = action == "conferir" ? .preview(input) : .confirm(input)
            return
        }
        if action == "restaurar" {
            guard fields.count == 5, let token = fields["id"] as? String, let id = UUID(uuidString: token),
                  let yes = fields["confirmado"] as? NSNumber,
                  CFGetTypeID(yes) == CFBooleanGetTypeID(), yes.boolValue else { throw BackupIssue.confirmation }
            self = .restore(id)
            return
        }
        guard fields.count == 3 else { throw BackupIssue.invalid }
        switch action {
        case "estado": self = .state
        case "escolherPasta": self = .choose
        case "copiarAgora": self = .run
        case "listar": self = .list
        case "mostrarChave": self = .show
        default: throw BackupIssue.invalid
        }
    }
}

extension Receipt {
    var summary: [String: Any] {
        ["id": id.uuidString.lowercased(), "data": date, "bytes": bytes, "notas": includesNotes]
    }
}

private func response(_ value: Any) throws -> ResultadoDoServico {
    .dados(try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]))
}

private extension BackupIssue {
    var result: ResultadoDoServico {
        let message: String
        switch self {
        case .noFolder: message = "Escolha uma pasta para as cópias."
        case .missing: message = "Conecte o disco ou escolha a pasta de novo."
        case .denied: message = "Confira a permissão de acesso à pasta."
        case .full: message = "Não há espaço para a cópia."
        case .notes: message = "Não foi possível ler a pasta completa das notas."
        case .changed: message = "Os arquivos mudaram durante a cópia. Tente de novo."
        case .database: message = "Não foi possível conferir os dados do app."
        case .overlap: message = "Escolha uma pasta fora dos dados do app e das notas."
        case .version: message = "Esta cópia é de uma versão mais nova. Atualize o app."
        case .truncated: message = "O arquivo de cópia está incompleto."
        case .confirmation: message = "Confira a cópia novamente antes de restaurar."
        case .reopen: message = "Reabra o app para usar os dados restaurados."
        case .invalid: message = "Não foi possível conferir a cópia."
        case .key: message = "Confira a chave de recuperação."
        case .busy: message = "Aguarde o fim da operação em andamento."
        case .io: message = "O Mac não confirmou a operação."
        }
        return .falha(codigo: rawValue, mensagem: message)
    }
}

@MainActor
package final class BackupBridge {
    private let engine: BackupEngine
    private let notes: NoteBridge
    private var busy = false
    private var lastError: BackupIssue?
    private var timer: Task<Void, Never>?
    private var attempted: Date?
    #if PROVA_LOCAL
    private var selectedBrokenFile = false
    #endif

    private var plan: RestorePlan?
    private var expiry: Task<Void, Never>?
    private let save: @MainActor () async -> Bool
    private let pause: @MainActor (Bool) async -> Void
    package private(set) var switching = false
    package private(set) var mustReopen = false

    package init(directory: URL, notes: NoteBridge, save: @escaping @MainActor () async -> Bool,
                 pause: @escaping @MainActor (Bool) async -> Void) {
        self.save = save
        self.pause = pause
        #if PROVA_LOCAL
        engine = BackupEngine(directory: directory, scoped: !WindowTrial.enabled)
        #else
        engine = BackupEngine(directory: directory)
        #endif
        self.notes = notes
    }

    // Só existe durante a vida da janela. Ao acordar, confere o dia civil atual.
    package func start() {
        guard timer == nil else { return }
        timer = Task { [weak self] in
            while !Task.isCancelled {
                guard self != nil else { return }
                await self?.tick(Date())
                do { try await Task.sleep(for: .seconds(900)) } catch { return }
            }
        }
    }

    private func source() throws -> NotesTree? {
        do { return try notes.backupFolder().map(NotesTree.init) }
        catch { throw BackupIssue.notes }
    }

    private func tick(_ now: Date) async {
        guard !mustReopen, !busy, attempted.map({ !Calendar.current.isDate($0, inSameDayAs: now) }) ?? true else { return }
        let engine = engine
        do {
            guard try await Task.detached(priority: .utility, operation: { try engine.due(now) }).value,
                  !mustReopen, !busy else { return }
            busy = true
            defer { busy = false }
            attempted = now
            _ = try await perform(now, automatic: true)
            lastError = nil
        } catch {
            let issue = BackupIssue.wrap(error)
            if issue == .noFolder { return }
            if issue == .missing && !FileManager.default.fileExists(atPath: engine.directory.path) { return }
            lastError = issue
        }
    }

    private func perform(_ now: Date, automatic: Bool) async throws -> Receipt {
        let tree = try source()
        let engine = engine
        return try await Task.detached(priority: .utility) {
            try engine.run(now: now, notes: tree, automatic: automatic)
        }.value
    }

    private func state(afterChoice: Bool = false) async throws -> ResultadoDoServico {
        let engine = engine
        let error = lastError
        let working = busy && !afterChoice
        return try await Task.detached(priority: .utility) {
            var data: [String: Any] = [
                "pasta": NSNull(), "ultima": NSNull(), "chaveConfirmada": false,
                "emAndamento": working, "erro": NSNull(),
            ]
            if let receipt = try? RestoredData.read(engine.directory), let previous = receipt.previous {
                data["anterior"] = previous
            }
            do {
                let (_, state) = try engine.configured()
                data["pasta"] = URL(fileURLWithPath: state.destination.path).lastPathComponent
                data["chaveConfirmada"] = state.confirmed
                if let item = state.last { data["ultima"] = item.summary }
                if let error { data["erro"] = error.rawValue }
                try state.destination.access(scoped: engine.scoped) { folder, _ in try folder.validate() }
            } catch BackupIssue.noFolder {
                // A pessoa ainda não ligou a cópia.
            } catch BackupIssue.missing where !FileManager.default.fileExists(atPath: engine.directory.path) {
                // Primeira abertura, antes de o motor local criar o banco.
            } catch {
                data["erro"] = BackupIssue.wrap(error).rawValue
            }
            return try response(data)
        }.value
    }

    package func reply(_ fields: [String: Any], window: NSWindow?) async -> ResultadoDoServico {
        do {
            guard !mustReopen else { throw BackupIssue.reopen }
            guard !switching else { throw BackupIssue.busy }
            let request = try BackupRequest(fields)
            if case .state = request { return try await state() }
            guard !busy else { throw BackupIssue.busy }
            busy = true
            defer { busy = false }
            let engine = engine
            switch request {
            case .preview(let code):
                plan = nil
                expiry?.cancel()
                guard let window else { throw BackupIssue.invalid }
                guard let url = await select(in: window, file: true, message: "Escolha a cópia cifrada para conferir.")
                else { return try response(NSNull()) }
                let verified = try await Task.detached { try RestorePlan(url: url, code: code, scoped: engine.scoped) }.value
                plan = verified
                expiry = Task { [weak self] in
                    do { try await Task.sleep(for: .seconds(900)) } catch { return }
                    self?.plan = nil
                }
                return try response(verified.preview)
            case .restore(let token):
                guard let window, let verified = plan, token == verified.token else { throw BackupIssue.confirmation }
                plan = nil
                expiry?.cancel()
                return try await restore(verified, token: token, in: window)
            case .choose:
                guard let window else { throw BackupIssue.invalid }
                guard let url = await select(in: window, destination: true,
                    message: "Escolha onde guardar as cópias cifradas. Guarde a chave em outro lugar.")
                else { return try response(NSNull()) }
                let tree = try source()
                try await Task.detached { try engine.configure(url, notes: tree) }.value
                lastError = nil
                attempted = nil
                return try await state(afterChoice: true)
            case .run:
                do {
                    let item = try await perform(Date(), automatic: false)
                    lastError = nil
                    return try response(item.summary)
                } catch {
                    lastError = BackupIssue.wrap(error)
                    throw error
                }
            case .list:
                return try await Task.detached {
                    try response(engine.list().map(\.summary))
                }.value
            case .show:
                return try response(Recovery.text(engine.configured().0.key))
            case .confirm(let input):
                try engine.confirm(input)
                return try response(NSNull())
            case .state: throw BackupIssue.invalid
            }
        } catch { return BackupIssue.wrap(error).result }
    }
}

extension RestorePlan {
    var preview: [String: Any] {
        ["id": token.uuidString.lowercased(), "data": header.date, "versao": Int(header.version),
         "registros": counts.rows, "tarefas": counts.tasks, "fotos": counts.photos,
         "notas": counts.markdown, "arquivos": counts.files, "pastas": counts.folders,
         "temPastaDeNotas": counts.hasNotes]
    }
}

private extension BackupBridge {
    func select(in window: NSWindow, file: Bool = false, destination: Bool = false, message: String) async -> URL? {
        #if PROVA_LOCAL
        if WindowTrial.enabled {
            let base = WindowTrial.root(engine.directory)
            if destination {
                let name = (try? engine.configured()) == nil ? "Primeiro" : "Segundo"
                return base.appendingPathComponent(name, isDirectory: true)
            }
            guard file else { return base }
            if selectedBrokenFile || CommandLine.arguments[1] == "backupUILibraryRestore" {
                return try? WindowTrial.file(engine.directory)
            }
            selectedBrokenFile = true
            return base.appendingPathComponent("danificada.msbackup")
        }
        #endif
        let panel = NSOpenPanel()
        panel.canChooseDirectories = !file
        panel.canChooseFiles = file
        panel.canCreateDirectories = !file
        panel.resolvesAliases = false
        panel.allowsMultipleSelection = false
        panel.prompt = file ? "Conferir" : "Usar esta pasta"
        panel.message = message
        guard await panel.beginSheetModal(for: window) == .OK else { return nil }
        return panel.url
    }

    func restore(_ verified: RestorePlan, token: UUID, in window: NSWindow) async throws -> ResultadoDoServico {
        var parent: URL?
        var target: URL?
        if verified.counts.hasNotes {
            parent = await select(in: window, message: "Onde criar a nova pasta de notas? Os arquivos ficarão sem cifra.")
            if parent == nil { return try response(NSNull()) }
        }
        if (try? engine.configured()) == nil {
            target = await select(in: window, message: "Escolha onde guardar as próximas cópias automáticas.")
            if target == nil { return try response(NSNull()) }
        }
        let date = Date(timeIntervalSince1970: Double(verified.header.date) / 1000)
        let confirm = NSAlert()
        confirm.messageText = "Restaurar a cópia de \(date.formatted())?"
        confirm.informativeText = """
        Versão \(verified.header.version) · \(verified.counts.rows) registros · \(verified.counts.markdown) notas · \(verified.counts.photos) fotos.
        Os dados atuais serão guardados ao lado dos novos. Será preciso reabrir o app.
        """
        confirm.addButton(withTitle: "Cancelar")
        confirm.addButton(withTitle: "Restaurar")
        #if PROVA_LOCAL
        let automatic = WindowTrial.enabled
        #else
        let automatic = false
        #endif
        if !automatic, await confirm.beginSheetModal(for: window) != .alertSecondButtonReturn {
            return try response(NSNull())
        }
        let sheet = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 340, height: 60),
                            styleMask: [.titled], backing: .buffered, defer: false)
        sheet.title = "Restaurando a cópia…"
        window.beginSheet(sheet, completionHandler: nil)
        defer { window.endSheet(sheet) }
        guard await save() else { throw BackupIssue.busy }
        switching = true
        defer { switching = false }
        let old = try? source()
        try await notes.pauseForRestore()
        await pause(true)
        let receipt: RestoredData
        let engine = engine
        do {
            receipt = try await Task.detached { [parent, target] in
                try engine.install(verified, confirmed: token, notesParent: parent, backupFolder: target, oldNotes: old)
            }.value
        } catch {
            await pause(false)
            notes.resumeAfterFailure()
            throw error
        }
        mustReopen = true
        timer?.cancel()
        let alert = NSAlert()
        alert.messageText = "Cópia restaurada. Reabra o app para continuar."
        var locations = [String]()
        if let previous = receipt.previous {
            let path = engine.directory.deletingLastPathComponent().appendingPathComponent(previous)
            locations.append("Os dados anteriores estão em \(path.path).")
        }
        if let parent, let notes = receipt.notes {
            locations.append("As notas estão em \(parent.appendingPathComponent(notes).path).")
        }
        alert.informativeText = locations.joined(separator: "\n")
        alert.addButton(withTitle: "Encerrar")
        // O AppKit enfileira a confirmação depois da folha de progresso.
        if !automatic { alert.beginSheetModal(for: window) { _ in NSApp.terminate(nil) } }
        var result: [String: Any] = ["reabrir": true, "anterior": NSNull(), "pastaNotas": NSNull()]
        if let previous = receipt.previous { result["anterior"] = previous }
        if let notes = receipt.notes { result["pastaNotas"] = notes }
        return try response(result)
    }
}
