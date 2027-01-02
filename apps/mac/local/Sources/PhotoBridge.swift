import AppKit
import DadosLocais
import ShellKit
import UniformTypeIdentifiers

@MainActor
final class PhotoBridge {
    private var gesture: (Int, ContinuousClock.Instant)?
    private var monitor: Any?
    private var selection: PhotoSelection?
    private var pending: LocalPhoto?
    private var expiry: Task<Void, Never>?
    private var generation = UUID()
    private var busy = false
    private var paused = false

    func setPaused(_ value: Bool) {
        paused = value
        reset()
    }

    init() {
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyDown]) {
            [weak self] event in
            if self?.busy == false, self?.paused == false, NSApp.isActive, let window = event.window, window.isKeyWindow,
               event.type != .keyDown || !event.isARepeat {
                self?.gesture = (window.windowNumber, .now)
            }
            return event
        }
    }

    func reset() {
        gesture = nil
        clearSelection()
    }

    private func clearSelection() {
        generation = UUID()
        expiry?.cancel()
        expiry = nil
        selection = nil
        pending = nil
    }

    func stop() {
        reset()
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }

    /// Uma ação explícita só pode abrir um seletor ou iniciar uma pesquisa.
    func consumeGesture(in window: NSWindow) -> Bool {
        #if PROVA_LOCAL
        if Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
           CommandLine.arguments.dropFirst().first == "backupUILibraryCreate" { return true }
        #endif
        guard NSApp.isActive, window.isKeyWindow, window.attachedSheet == nil,
              let gesture, gesture.0 == window.windowNumber, ContinuousClock.now - gesture.1 <= .seconds(1)
        else { return false }
        self.gesture = nil
        return true
    }

    private func pick(_ window: NSWindow) async throws -> URL? {
        #if PROVA_LOCAL
        if Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true,
           let mode = CommandLine.arguments.dropFirst().first,
           mode.hasPrefix("photo") || mode == "backupUILibraryCreate" {
            return Bundle.main.url(forResource: "sintetica", withExtension: "jpg")
        }
        #endif
        guard consumeGesture(in: window) else { throw PhotoIssue.invalid }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.jpeg, .png]
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = false
        panel.resolvesAliases = false
        return await panel.beginSheetModal(for: window) == .OK ? panel.url : nil
    }

    private func replyID(_ id: UUID?) throws -> ResultadoDoServico {
        .dados(try JSONEncoder().encode(id?.uuidString.lowercased()))
    }

    func reply(_ fields: [String: Any], window: NSWindow?, disk: LocalDisk) async -> ResultadoDoServico {
        do {
            guard !paused else { throw PhotoIssue.expired }
            if fields["contract"] as? String == Ponte.contrato, fields.count == 3,
               fields["type"] as? String == "fotos", fields["action"] as? String == "livros" {
                return .dados(try JSONEncoder().encode(await disk.bookPhotos()))
            }
            let request = try PhotoRequest(fields)
            let slot = request.slot
            switch request.action {
            case .read:
                return try replyID(try await disk.photoID(slot))
            case .discard(let id):
                // RecorteNativo descarta e escolhe de novo no mesmo clique.
                if selection?.id == id, selection?.slot == slot { clearSelection() }
                return try replyID(nil)
            default: break
            }
            guard !busy else { throw PhotoIssue.invalid }
            busy = true
            defer { busy = false }
            switch request.action {
            case .choose:
                guard let window else { throw PhotoIssue.invalid }
                clearSelection()
                let token = generation
                guard let url = try await pick(window), generation == token else { return try replyID(nil) }
                let picked = try await Task.detached(priority: .userInitiated) {
                    do { return try PhotoSelection(url: url, slot: slot) }
                    catch PhotoIssue.small { throw PhotoIssue.small }
                    catch { throw PhotoIssue.invalid }
                }.value
                guard generation == token else { throw PhotoIssue.expired }
                selection = picked
                expiry = Task { [weak self] in
                    do { try await Task.sleep(for: .seconds(600)) } catch { return }
                    if self?.generation == token { self?.reset() }
                }
                return .dados(try picked.preview())
            case .crop(let id, let box):
                guard let selection, selection.id == id, selection.slot == slot else { throw PhotoIssue.expired }
                pending = nil
                let cropped = try await Task.detached(priority: .userInitiated) {
                    do { return try selection.crop(box) }
                    catch PhotoIssue.small { throw PhotoIssue.small }
                    catch { throw PhotoIssue.invalid }
                }.value
                guard self.selection?.id == id else { throw PhotoIssue.expired }
                pending = cropped
                return try replyID(cropped.id)
            case .apply(let id, let newID, let previous):
                guard selection?.slot == slot, selection?.id == id, let pending, pending.id == newID
                else { throw PhotoIssue.expired }
                try await disk.replacePhoto(slot, previous: previous, with: pending)
                reset()
                return try replyID(newID)
            case .remove(let previous):
                try await disk.replacePhoto(slot, previous: previous, with: nil)
                return try replyID(nil)
            default: throw PhotoIssue.invalid
            }
        } catch PhotoIssue.changed {
            return .falha(codigo: "foto_mudou", mensagem: "A foto mudou. Confira a foto atual antes de continuar.")
        } catch PhotoIssue.expired {
            return .falha(codigo: "escolha_expirada", mensagem: "Escolha a imagem novamente.")
        } catch PhotoIssue.small {
            return .falha(codigo: "foto_pequena", mensagem: "A capa do Painel precisa de pelo menos 1224 pixels de largura.")
        } catch PhotoIssue.invalid {
            return .falha(codigo: "foto_invalida", mensagem: "Confira o recorte ou escolha outra imagem JPEG ou PNG de até 10 MB.")
        } catch is RecusaDaPonte {
            return .falha(codigo: "invalido", mensagem: "Confira o pedido da foto.")
        } catch {
            return .falha(codigo: "sem_resposta", mensagem: "Não foi possível confirmar a foto. Confira a pasta do app e o espaço disponível.")
        }
    }
}
