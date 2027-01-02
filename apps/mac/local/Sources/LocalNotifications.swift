import AppKit
import Foundation
import UserNotifications
import WebKit

/// Só o endereço vai para userInfo. Uma notificação antiga não pode abrir uma URL.
private struct Notice: Decodable {
    let id, tipo, item, disparo, titulo, corpo: String
    let evento, dia: String?

    static func valid(_ route: [String: String]) -> Bool {
        guard let item = route["item"], UUID(uuidString: item) != nil else { return false }
        switch route["tipo"] {
        case "contaapagar", "tarefa": return route.count == 2
        case "compromisso":
            guard route.count == 4, let event = route["evento"], UUID(uuidString: event) != nil,
                  let day = route["dia"] else { return false }
            return day.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        default: return false
        }
    }

    func request(_ clock: ISO8601DateFormatter) -> UNNotificationRequest? {
        var route = ["tipo": tipo, "item": item]
        route["evento"] = evento
        route["dia"] = dia
        guard Self.valid(route), UUID(uuidString: id) != nil, !titulo.isEmpty,
              let date = clock.date(from: disparo) ?? ISO8601DateFormatter().date(from: disparo)
        else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        var parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        parts.timeZone = calendar.timeZone
        let content = UNMutableNotificationContent()
        // A tela bloqueada pode manter banners antigos depois de ocultar valores.
        // Nunca deixe ali uma quantia escrita no próprio nome da conta.
        content.title = tipo == "contaapagar" && titulo.contains(where: \.isNumber) ? "Conta a pagar" : titulo
        content.body = corpo
        content.userInfo = route
        content.sound = .default
        return UNNotificationRequest(identifier: id, content: content,
            trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false))
    }
}

private struct Pending: Equatable, Sendable {
    let title, body: String
    let route: [String: String]
    let date: DateComponents?

    init(_ request: UNNotificationRequest) {
        title = request.content.title
        body = request.content.body
        route = request.content.userInfo as? [String: String] ?? [:]
        date = (request.trigger as? UNCalendarNotificationTrigger)?.dateComponents
    }
}

@MainActor
final class LocalNotifications: NSObject, UNUserNotificationCenterDelegate {
    private let key = "localNotificationsEnabled"
    private let center = UNUserNotificationCenter.current()
    private weak var page: WKWebView?
    private var clicks = [[String: String]]()
    private var active = false
    private var paused = false
    private var tail: Task<String, Never>?
    #if PROVA_LOCAL
    let trial = NotificationTrial()
    #endif

    func start() {
        #if PROVA_LOCAL
        return
        #else
        center.delegate = self
        #endif
    }

    func attach(_ page: WKWebView) { self.page = page }

    func activated() {
        guard !paused, let page, page.isLocalPage else { return }
        page.evaluateJavaScript("window.dispatchEvent(new Event('casca:avisos'))", completionHandler: nil)
    }

    private func permission(ask: Bool) async -> String {
        #if PROVA_LOCAL
        return trial.permission(ask: ask)
        #else
        let state: String = await withCheckedContinuation { done in
            center.getNotificationSettings { @Sendable settings in
                switch settings.authorizationStatus {
                case .notDetermined: done.resume(returning: "unknown")
                case .denied: done.resume(returning: "denied")
                default: done.resume(returning: "on")
                }
            }
        }
        guard state == "unknown", ask else { return state }
        return await withCheckedContinuation { done in
            center.requestAuthorization(options: [.alert, .sound]) { @Sendable granted, error in
                done.resume(returning: error != nil ? "error" : granted ? "on" : "denied")
            }
        }
        #endif
    }

    private func pending() async -> [String: Pending] {
        #if PROVA_LOCAL
        return trial.requests.mapValues(Pending.init)
        #else
        await withCheckedContinuation { done in
            center.getPendingNotificationRequests { @Sendable requests in
                done.resume(returning: Dictionary(uniqueKeysWithValues: requests.map { ($0.identifier, Pending($0)) }))
            }
        }
        #endif
    }

    private func add(_ request: UNNotificationRequest) async -> Bool {
        #if PROVA_LOCAL
        trial.requests[request.identifier] = request
        return true
        #else
        await withCheckedContinuation { done in
            center.add(request) { @Sendable error in done.resume(returning: error == nil) }
        }
        #endif
    }

    private func cancel(_ ids: [String]? = nil) {
        #if PROVA_LOCAL
        if let ids { for id in ids { trial.requests[id] = nil } }
        else { trial.requests.removeAll() }
        #else
        if let ids {
            center.removePendingNotificationRequests(withIdentifiers: ids)
            center.removeDeliveredNotifications(withIdentifiers: ids)
        } else {
            center.removeAllPendingNotificationRequests()
            center.removeAllDeliveredNotifications()
        }
        #endif
    }

    func pause(_ value: Bool) async {
        paused = value
        if value {
            clicks.removeAll()
            _ = await tail?.value
            #if PROVA_LOCAL
            proofMark("fila antes da troca \(trial.requests.count)")
            #endif
            cancel()
            #if PROVA_LOCAL
            proofMark("fila durante a troca \(trial.requests.count)")
            #endif
        } else { activated() }
    }

    // Não intercalar duas respostas do sistema. Na restauração, aguardar o último
    // add em voo e cancelar a fila antes de trocar a pasta do banco.
    func reply(_ message: String) async -> String {
        guard !paused else { return "off" }
        if message == "ready" {
            active = true
            flush()
            return "ready"
        }
        let before = tail
        let job = Task { @MainActor in
            _ = await before?.value
            return await self.update(message)
        }
        tail = job
        return await job.value
    }

    private func update(_ message: String) async -> String {
        guard !paused else { return "off" }
        if message == "disable" {
            UserDefaults.standard.set(false, forKey: key)
            cancel()
            return "off"
        }
        let ask = message == "enable"
        guard ask || UserDefaults.standard.bool(forKey: key) else { return "off" }
        let state = await permission(ask: ask)
        if ask && state != "error" { UserDefaults.standard.set(true, forKey: key) }
        guard !paused else { return "off" }
        guard state == "on" else {
            cancel()
            return state == "unknown" ? "off" : state
        }
        if ask { return state }
        guard message.utf8.count < 512_000,
              let rows = try? JSONDecoder().decode([Notice].self, from: Data(message.utf8)),
              rows.count <= 64, Set(rows.map(\.id)).count == rows.count else { return "error" }
        let clock = ISO8601DateFormatter()
        clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let requests = rows.compactMap { $0.request(clock) }
        let old = await pending()
        let ids = Set(requests.map(\.identifier))
        let obsolete = old.keys.filter { !ids.contains($0) }
        if !obsolete.isEmpty { cancel(obsolete) }
        var success = requests.count == rows.count
        for request in requests where old[request.identifier] != Pending(request) {
            guard !paused else { return "off" }
            guard (request.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() != nil else { continue }
            if !(await add(request)) {
                cancel([request.identifier])
                success = false
            }
        }
        let stored = await pending()
        for request in requests where (request.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() != nil {
            if stored[request.identifier] == nil { success = false }
        }
        return success ? "on" : "partial"
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
           let route = response.notification.request.content.userInfo as? [String: String] {
            Task { @MainActor in self.open(route) }
        }
        completionHandler()
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func open(_ route: [String: String]) {
        guard !paused, Notice.valid(route) else { return }
        clicks.append(route)
        flush()
    }

    private func flush() {
        guard active, !paused, !clicks.isEmpty, let page, page.isLocalPage else { return }
        NSApp.activate(ignoringOtherApps: true)
        page.window?.deminiaturize(nil)
        page.window?.makeKeyAndOrderFront(nil)
        for route in clicks {
            page.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('casca:abrirAviso', {detail: route}))",
                                     arguments: ["route": route], in: nil, in: .page, completionHandler: nil)
        }
        clicks.removeAll()
    }
}
