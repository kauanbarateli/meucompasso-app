#if PROVA_LOCAL
import Foundation
import UserNotifications

/// Somente o destino final é simulado: a fila contém os pedidos nativos já montados.
@MainActor
final class NotificationTrial {
    private let mode = CommandLine.arguments.dropFirst().first ?? ""
    var enabled: Bool {
        Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true &&
            ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" &&
            mode.hasPrefix("notice")
    }
    var requests: [String: UNNotificationRequest] = [:]
    private var asks = 0
    func permission(ask: Bool) -> String {
        if ask { asks += 1 }
        return mode == "noticeDenied" ? "denied" : "on"
    }

    func handle(_ message: String, _ owner: LocalNotifications) -> Any? {
        guard enabled else { return nil }
        if message == "proof" {
            let rows = requests.values.map { request -> [String: Any] in
                let trigger = request.trigger as? UNCalendarNotificationTrigger
                return ["id": request.identifier, "route": request.content.userInfo,
                        "title": request.content.title, "body": request.content.body,
                        "time": trigger?.nextTriggerDate()?.timeIntervalSince1970 ?? 0]
            }
            return ["asks": asks, "rows": rows] as [String: Any]
        }
        if message.hasPrefix("click:"), let request = requests[String(message.dropFirst(6))],
           let route = request.content.userInfo as? [String: String] {
            owner.open(route)
            return true
        }
        return nil
    }

    // Medição independente, sem pedir nem conceder permissão. Nenhum som ou disparo
    // durante a prova. Conta o que o sistema manteve, além do retorno de add.
    func probe() async {
        guard enabled, mode == "noticeProbe" else { exit(75) }
        let center = UNUserNotificationCenter.current()
        let status: Int = await withCheckedContinuation { done in
            center.getNotificationSettings { @Sendable settings in
                done.resume(returning: settings.authorizationStatus.rawValue)
            }
        }
        proofMark("autorização real \(status)")
        var accepted = 0
        var failure = 0
        let keys = (1...80).map { "notice-trial-\($0)" }
        for (n, key) in keys.enumerated() {
            let content = UNMutableNotificationContent()
            content.title = "Ensaio"
            let time = UNTimeIntervalNotificationTrigger(timeInterval: Double(3600 + n * 60), repeats: false)
            let request = UNNotificationRequest(identifier: key, content: content, trigger: time)
            let code: Int = await withCheckedContinuation { done in
                center.add(request) { @Sendable error in done.resume(returning: (error as NSError?)?.code ?? 0) }
            }
            if code == 0 { accepted += 1 } else { failure = code }
        }
        let held: Int = await withCheckedContinuation { done in
            center.getPendingNotificationRequests { @Sendable requests in
                done.resume(returning: requests.filter { keys.contains($0.identifier) }.count)
            }
        }
        center.removePendingNotificationRequests(withIdentifiers: keys)
        proofMark("macOS real 80 pedidos, aceitos \(accepted), pendentes \(held), erro \(failure)")
    }
}
#endif
