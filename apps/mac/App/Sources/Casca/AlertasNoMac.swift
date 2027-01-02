import Alertas
import AppKit
import os
import ShellKit

/// Os alertas deste Mac, a partir do que a central de avisos prevê.
@MainActor
final class AlertasNoMac {
    private static let chaveDoTitulo = "alertasComTitulo"
    private static let chaveDeDesligados = "alertasDesligados"
    private static let chaveDaExplicacao = "alertasExplicados"

    private let central: any CentralDoMac
    private let preferencias: UserDefaults
    private let agora: () -> Date
    /// Só as contagens: nem item, nem texto, nem conta.
    private let registro = Logger(subsystem: Identidade.identificador, category: "alertas")
    /// Diz para que serve antes de o macOS perguntar. Falso: a pessoa deixou para depois.
    var explicar: @MainActor () async -> Bool? = { false }
    /// Sobe a cada saída ou troca: um agendamento começado antes não termina depois.
    private var geracao = 0

    init(central: any CentralDoMac, preferencias: UserDefaults, agora: @escaping () -> Date = Date.init) {
        (self.central, self.preferencias, self.agora) = (central, preferencias, agora)
    }

    /// Por Mac, e desligado até a pessoa ligar.
    var mostrarTitulo: Bool {
        get { preferencias.bool(forKey: Self.chaveDoTitulo) }
        set { preferencias.set(newValue, forKey: Self.chaveDoTitulo) }
    }

    /// A escolha em Ajustes: desligados, nada é agendado neste Mac.
    var ligados: Bool {
        get { !preferencias.bool(forKey: Self.chaveDeDesligados) }
        set {
            preferencias.set(!newValue, forKey: Self.chaveDeDesligados)
            if !newValue { cancelarTudo() }
        }
    }

    func permissao() async -> PermissaoDeAlerta { await central.permissao() }

    /// O pedido feito pela pessoa, na tela que explica.
    func pedirPermissao() async {
        preferencias.set(true, forKey: Self.chaveDaExplicacao)
        _ = await central.pedirPermissao()
    }

    /// Deixa o sistema igual à relação da central. No primeiro aviso, explica e pede a permissão.
    /// `ate` é o fim do prazo sem contato: depois dele o app não mostraria o item.
    func atualizar(_ previstos: [AvisoPrevisto], conta: String, ate: Date) async {
        guard ligados else { return }
        let desta = geracao
        let desejados = Planejamento.alertas(
            de: previstos.filter { $0.devido < ate }, conta: conta, mostrarTitulo: mostrarTitulo, agora: agora())
        var permissao = await central.permissao()
        if permissao == .indefinida, !desejados.isEmpty, !preferencias.bool(forKey: Self.chaveDaExplicacao),
            // Nulo: não deu para mostrar, e fica para a próxima.
            let aceitou = await explicar()
        {
            preferencias.set(true, forKey: Self.chaveDaExplicacao)
            if aceitou, desta == geracao, await central.pedirPermissao() { permissao = .concedida }
        }
        guard desta == geracao, permissao == .concedida else { return }
        let pendentes = await central.pendentes()
        guard desta == geracao else { return }
        let plano = Planejamento.plano(desejados: desejados, pendentes: pendentes)
        if !plano.cancelar.isEmpty || !plano.agendar.isEmpty {
            registro.notice("alertas agendados: \(plano.agendar.count), cancelados: \(plano.cancelar.count)")
        }
        if !plano.cancelar.isEmpty { central.cancelar(plano.cancelar) }
        for alerta in plano.agendar {
            await central.agendar(alerta)
            // Saída ou troca durante a espera: o que acabou de entrar sai.
            guard desta == geracao else { return central.cancelar([alerta.identificador]) }
        }
    }

    /// O que sobrou de outra conta, de antes de o app abrir, sai mesmo sem rede.
    func manterSoDa(conta: String) async {
        let prefixo = "alerta.\(Planejamento.marcaDaConta(conta))."
        let outros = await central.pendentes().map(\.identificador).filter { !$0.hasPrefix(prefixo) }
        if !outros.isEmpty { central.cancelar(outros) }
    }

    func cancelarTudo() {
        geracao += 1
        central.cancelarTudo()
    }
}

/// A explicação que vem antes de o macOS perguntar.
@MainActor
enum ConfirmacaoDeAlertas {
    static func explicar(na janela: NSWindow?) async -> Bool? {
        let alerta = NSAlert()
        alerta.messageText = "Ser avisado na hora"
        alerta.informativeText =
            "Este Mac pode mostrar uma notificação na hora de cada aviso, mesmo sem internet. O texto é genérico, a não ser que você escolha mostrar o título em Ajustes. Em seguida, o macOS pede a sua permissão."
        alerta.addButton(withTitle: "Continuar")
        alerta.addButton(withTitle: "Agora não")
        guard let janela, janela.isVisible else { return nil }
        return await alerta.beginSheetModal(for: janela) == .alertFirstButtonReturn
    }
}
