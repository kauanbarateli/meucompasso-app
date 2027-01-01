import Alertas
import Foundation
import UserNotifications

/// A central de notificações do macOS. Só o app de verdade a cria: nem o ensaio nem os testes.
@MainActor
final class NotificacoesDoSistema: NSObject, CentralDoMac, UNUserNotificationCenterDelegate {
    private let centro = UNUserNotificationCenter.current()
    /// Tipo, item e marca da conta do alerta em que a pessoa clicou.
    var aoClicar: (@MainActor (String, String, String) -> Void)?

    override init() {
        super.init()
        centro.delegate = self
    }

    func permissao() async -> PermissaoDeAlerta {
        await withCheckedContinuation { continuar in
            // `@Sendable`: o retorno chega fora do ator principal e não pode herdar o isolamento dele.
            centro.getNotificationSettings { @Sendable ajustes in
                switch ajustes.authorizationStatus {
                case .notDetermined: continuar.resume(returning: .indefinida)
                case .denied: continuar.resume(returning: .negada)
                default: continuar.resume(returning: .concedida)
                }
            }
        }
    }

    func pedirPermissao() async -> Bool {
        await withCheckedContinuation { continuar in
            centro.requestAuthorization(options: [.alert, .sound]) { @Sendable concedida, _ in
                continuar.resume(returning: concedida)
            }
        }
    }

    func pendentes() async -> [AlertaPendente] {
        await withCheckedContinuation { continuar in
            centro.getPendingNotificationRequests { @Sendable pedidos in
                continuar.resume(
                    returning: pedidos.map {
                        AlertaPendente(
                            identificador: $0.identifier,
                            assinatura: $0.content.userInfo["assinatura"] as? String ?? "",
                            item: $0.content.userInfo["item"] as? String ?? "")
                    })
            }
        }
    }

    func agendar(_ alerta: Alerta) async {
        let conteudo = UNMutableNotificationContent()
        conteudo.body = alerta.texto
        conteudo.sound = .default
        conteudo.userInfo = [
            "tipo": alerta.tipo, "item": alerta.item, "conta": alerta.conta, "assinatura": alerta.assinatura,
        ]
        var calendario = Calendar(identifier: .gregorian)
        calendario.timeZone = TimeZone(identifier: "UTC") ?? calendario.timeZone
        var hora = calendario.dateComponents(
            [.year, .month, .day, .hour, .minute, .second], from: alerta.quando)
        hora.timeZone = calendario.timeZone
        let pedido = UNNotificationRequest(
            identifier: alerta.identificador, content: conteudo,
            trigger: UNCalendarNotificationTrigger(dateMatching: hora, repeats: false))
        await withCheckedContinuation { (continuar: CheckedContinuation<Void, Never>) in
            centro.add(pedido) { @Sendable _ in continuar.resume() }
        }
    }

    func cancelar(_ identificadores: [String]) {
        centro.removePendingNotificationRequests(withIdentifiers: identificadores)
        centro.removeDeliveredNotifications(withIdentifiers: identificadores)
    }

    func cancelarTudo() {
        centro.removeAllPendingNotificationRequests()
        centro.removeAllDeliveredNotifications()
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive resposta: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let dados = resposta.notification.request.content.userInfo
        if let tipo = dados["tipo"] as? String, let item = dados["item"] as? String,
            let conta = dados["conta"] as? String
        {
            Task { @MainActor in self.aoClicar?(tipo, item, conta) }
        }
        completionHandler()
    }

    /// Com o app à frente, o alerta aparece do mesmo jeito.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notificacao: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }
}
