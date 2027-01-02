import AppKit
import Carbon

/// Registra uma combinação, sem monitor global de teclado. Só a escolha vai às preferências.
@MainActor
final class CaptureShortcut {
    private static let keys = ["c": kVK_ANSI_C, "space": kVK_Space, "n": kVK_ANSI_N]
    private let preference = "localCaptureShortcut"
    private let open: () -> Void
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var sequence: UInt32 = 0
    private(set) var selected = "c"
    private(set) var unavailable: String?

    init(open: @escaping () -> Void) {
        self.open = open
        var type = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var id = EventHotKeyID()
            guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                nil, MemoryLayout<EventHotKeyID>.size, nil, &id) == noErr,
                id.signature == 0x4C434150 else { return OSStatus(eventNotHandledErr) }
            MainActor.assumeIsolated {
                let shortcut = Unmanaged<CaptureShortcut>.fromOpaque(context).takeUnretainedValue()
                if shortcut.hotKey != nil && id.id == shortcut.sequence { shortcut.open() }
            }
            return noErr
        }, 1, &type, Unmanaged.passUnretained(self).toOpaque(), &handler)
        let saved = UserDefaults.standard.string(forKey: preference) ?? "c"
        selected = Self.keys[saved] != nil || saved == "off" ? saved : "c"
        choose(selected)
    }

    func stop() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let handler { RemoveEventHandler(handler) }
        self.hotKey = nil
        self.handler = nil
    }

    func reply(_ value: String) -> [String: String]? {
        guard value == "state" || value == "off" || Self.keys[value] != nil else { return nil }
        if value != "state" { choose(value) }
        return ["selected": selected, "unavailable": unavailable ?? ""]
    }

    private func choose(_ key: String) {
        if hotKey != nil && key == selected { unavailable = nil; return }
        var next: EventHotKeyRef?
        if let code = Self.keys[key] {
            let id = EventHotKeyID(signature: 0x4C434150, id: sequence &+ 1)
            guard handler != nil, RegisterEventHotKey(UInt32(code), UInt32(controlKey | optionKey),
                id, GetApplicationEventTarget(), OptionBits(kEventHotKeyExclusive), &next) == noErr,
                next != nil else {
                unavailable = key
                return
            }
        }
        // Se o novo estiver ocupado, o anterior continua funcionando.
        if let hotKey { UnregisterEventHotKey(hotKey) }
        sequence &+= 1
        hotKey = next
        selected = key
        unavailable = nil
        UserDefaults.standard.set(key, forKey: preference)
    }

    #if PROVA_LOCAL
    // Entrega ao Carbon o evento da inscrição real, sem injetar teclas no sistema.
    func press() -> Bool {
        var event: EventRef?
        var id = EventHotKeyID(signature: 0x4C434150, id: sequence)
        guard hotKey != nil,
              CreateEvent(nil, OSType(kEventClassKeyboard), UInt32(kEventHotKeyPressed),
                          GetCurrentEventTime(), 0, &event) == noErr, let event else { return false }
        defer { ReleaseEvent(event) }
        return SetEventParameter(event, EventParamName(kEventParamDirectObject),
            EventParamType(typeEventHotKeyID), MemoryLayout<EventHotKeyID>.size, &id) == noErr &&
            SendEventToEventTarget(event, GetApplicationEventTarget()) == noErr
    }
    #endif
}
