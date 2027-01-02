import AppKit
import Carbon

/// Hot keys do sistema não exigem a permissão de Acessibilidade.
@MainActor
final class AtalhoDeCaptura {
    private struct Opcao {
        let nome: String
        let tecla: UInt32
        let modificadores: UInt32
    }
    private static let opcoes = [
        Opcao(nome: "⌃⌥C", tecla: UInt32(kVK_ANSI_C), modificadores: UInt32(controlKey | optionKey)),
        Opcao(nome: "⌃⌥Espaço", tecla: UInt32(kVK_Space), modificadores: UInt32(controlKey | optionKey)),
        Opcao(nome: "⌃⌥N", tecla: UInt32(kVK_ANSI_N), modificadores: UInt32(controlKey | optionKey)),
    ]
    private let preferencias: UserDefaults
    private let abrir: @MainActor () -> Void
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var registrado: Int?
    private(set) var ocupado = false
    private let chave = "atalhoCaptura"

    init(preferencias: UserDefaults = .standard, abrir: @escaping @MainActor () -> Void) {
        self.preferencias = preferencias
        self.abrir = abrir
        var tipo = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, evento, contexto in
            guard let evento, let contexto else { return OSStatus(eventNotHandledErr) }
            var id = EventHotKeyID()
            guard GetEventParameter(evento, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                nil, MemoryLayout<EventHotKeyID>.size, nil, &id) == noErr,
                id.signature == 0x43415054 else { return OSStatus(eventNotHandledErr) }
            MainActor.assumeIsolated {
                Unmanaged<AtalhoDeCaptura>.fromOpaque(contexto).takeUnretainedValue().abrir()
            }
            return noErr
        }, 1, &tipo, Unmanaged.passUnretained(self).toOpaque(), &handler)
        let salvo = preferencias.object(forKey: chave) as? Int ?? 0
        _ = registrar(salvo)
    }

    func encerrar() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let handler { RemoveEventHandler(handler) }
        hotKey = nil
        handler = nil
        registrado = nil
    }

    @discardableResult
    private func registrar(_ indice: Int) -> Bool {
        if indice == Self.opcoes.count {
            if let hotKey { UnregisterEventHotKey(hotKey) }
            hotKey = nil
            registrado = nil
            preferencias.set(indice, forKey: chave)
            ocupado = false
            return true
        }
        guard Self.opcoes.indices.contains(indice) else { return false }
        if registrado == indice { ocupado = false; return true }
        let opcao = Self.opcoes[indice]
        var nova: EventHotKeyRef?
        let resultado = RegisterEventHotKey(opcao.tecla, opcao.modificadores,
            EventHotKeyID(signature: 0x43415054, id: UInt32(indice + 1)), GetApplicationEventTarget(), 0, &nova)
        guard resultado == noErr, let nova else { ocupado = true; return false }
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nova
        registrado = indice
        preferencias.set(indice, forKey: chave)
        ocupado = false
        return true
    }

    func ajustes() {
        let alerta = NSAlert()
        alerta.messageText = "Atalho da captura"
        alerta.informativeText = ocupado ? "Este atalho já está ocupado. Escolha outro." : "Escolha um atalho global para abrir a captura."
        let opcoes = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 240, height: 26))
        opcoes.addItems(withTitles: Self.opcoes.map(\.nome) + ["Desligado"])
        let escolhido = preferencias.object(forKey: chave) as? Int ?? 0
        opcoes.selectItem(at: min(max(0, escolhido), Self.opcoes.count))
        alerta.accessoryView = opcoes
        alerta.addButton(withTitle: "Salvar")
        alerta.addButton(withTitle: "Cancelar")
        if alerta.runModal() == .alertFirstButtonReturn, !registrar(opcoes.indexOfSelectedItem) {
            let aviso = NSAlert()
            aviso.messageText = "Atalho ocupado"
            aviso.informativeText = "Outro aplicativo já usa este atalho. Abra Ajustes e escolha outro."
            aviso.addButton(withTitle: "OK")
            aviso.runModal()
        }
    }
}
