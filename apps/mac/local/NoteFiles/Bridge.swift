import AppKit
import ShellKit

/// A janela verifica a origem e nunca recebe o endereço completo da pasta.
@MainActor
public final class NoteBridge {
    private let access: FolderAccess
    private let operations = NoteOperations()
    private var observers: Set<String> = []
    private var watch: Task<Void, Never>?
    private var choosing = false
    private let notify: @MainActor () -> Void

    #if PROVA_LOCAL
    public static func receiveTestFolder(_ url: URL) { FolderAccess.proofFolder = url }
    #endif

    public init(base: URL, name: String, notify: @escaping @MainActor () -> Void) {
        access = FolderAccess(base: base, suggestion: name + " Notas")
        self.notify = notify
    }

    public func reply(_ fields: [String: Any], window: NSWindow?) async -> ResultadoDoServico {
        do {
            let request = try NoteRequest(fields)
            switch request {
            case .status: return try access.status()
            case .choose:
                guard let window, !choosing else { throw NoteError.invalid }
                choosing = true
                defer { choosing = false }
                guard try await access.choose(window: window) else { return .dados(Data("null".utf8)) }
                await operations.reset()
                if !observers.isEmpty { _ = await operations.changed(try? access.current()) }
                notify()
                return try access.status()
            case .openOutside(let path):
                guard !choosing else { throw NoteError.folder }
                try access.current().openOutside(path) { NSWorkspace.shared.open($0) }
            case .show:
                let folder = try access.current()
                _ = try folder.root()
                NSWorkspace.shared.activateFileViewerSelecting([folder.url])
            case .observe(let id, let start):
                if start {
                    guard observers.count < 64 else { throw NoteError.invalid }
                    observers.insert(id)
                    if watch == nil {
                        _ = await operations.changed(try? access.current())
                        if !observers.isEmpty, watch == nil { startWatching() }
                    }
                } else {
                    observers.remove(id)
                    if observers.isEmpty {
                        watch?.cancel()
                        watch = nil
                    }
                }
            default:
                guard !choosing else { throw NoteError.folder }
                return try await operations.run(request, in: access.current())
            }
            return .dados(Data("null".utf8))
        } catch let issue as NoteError { return issue.result }
        catch { return NoteError.io.result }
    }

    // Inclui escritas feitas sem NSFileCoordinator e mudanças em subpastas.
    // Não há leitura do corpo nem varredura sem observador.
    private func startWatching() {
        watch = Task { [weak self] in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
                guard let self else { return }
                if await operations.changed(try? access.current()), !Task.isCancelled { notify() }
            }
        }
    }
}

// A cópia usa a mesma autorização já validada das notas. Uma escolha que
// deixou de abrir nunca pode virar silenciosamente uma cópia sem notas.
extension NoteBridge {
    package func backupFolder() throws -> (URL, FileHandle)? {
        guard !choosing else { throw NoteError.folder }
        guard try access.hasSelection() else { return nil }
        let folder = try access.current()
        let dir = try folder.root()
        let fd = withExtendedLifetime(dir) { dup(dir.descriptor) }
        guard fd >= 0 else { throw NoteError.folder }
        return (folder.url, FileHandle(fileDescriptor: fd, closeOnDealloc: true))
    }
}

extension NoteBridge {
    package func pauseForRestore() async throws {
        guard !choosing else { throw NoteError.folder }
        choosing = true
        watch?.cancel()
        watch = nil
        await operations.reset()
    }

    package func resumeAfterFailure() {
        choosing = false
        if !observers.isEmpty { startWatching() }
    }
}
