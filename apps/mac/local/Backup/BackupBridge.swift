import AppKit
import NoteFiles
import ShellKit

enum BackupRequest: Sendable {
    case state, choose, run, list, show, confirm(String)

    init(_ fields: [String: Any]) throws {
        guard fields["contract"] as? String == Ponte.contrato,
              fields["type"] as? String == "copiaLocal",
              let action = fields["action"] as? String else { throw BackupIssue.invalid }
        if action == "confirmarChave" {
            guard fields.count == 4, let input = fields["chave"] as? String,
                  input.utf8.count <= 128 else { throw BackupIssue.key }
            self = .confirm(input)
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

    package init(directory: URL, notes: NoteBridge) {
        engine = BackupEngine(directory: directory)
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
        guard !busy, attempted.map({ !Calendar.current.isDate($0, inSameDayAs: now) }) ?? true else { return }
        let engine = engine
        do {
            guard try await Task.detached(priority: .utility, operation: { try engine.due(now) }).value,
                  !busy else { return }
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
            let request = try BackupRequest(fields)
            if case .state = request { return try await state() }
            guard !busy else { throw BackupIssue.busy }
            busy = true
            defer { busy = false }
            let engine = engine
            switch request {
            case .choose:
                guard let window else { throw BackupIssue.invalid }
                let panel = NSOpenPanel()
                panel.canChooseDirectories = true
                panel.canChooseFiles = false
                panel.canCreateDirectories = true
                panel.allowsMultipleSelection = false
                panel.resolvesAliases = false
                panel.prompt = "Usar esta pasta"
                panel.message = "Escolha onde guardar as cópias cifradas. Guarde a chave em outro lugar."
                guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else {
                    return try response(NSNull())
                }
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
