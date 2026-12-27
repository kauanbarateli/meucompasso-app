import AppKit
import Foundation
import ShellKit

/// O resumo é recebido pronto e só vive enquanto esta instância do app está em execução.
@MainActor
final class StatusDaBarra: NSObject {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let abrir: @MainActor () -> Void
    /// "Sem internet", ou o que vale quando o serviço é deste Mac.
    private let semServico: String

    init(servicoLocal: Bool = false, abrir: @escaping @MainActor () -> Void) {
        semServico = servicoLocal ? "Serviço deste Mac parado" : "Sem internet"
        self.abrir = abrir
        super.init()
        item.button?.image = NSImage(systemSymbolName: "checkmark.circle", accessibilityDescription: "Resumo")
        atualizar(nil)
    }

    func atualizar(_ resumo: ResumoDaBarra?) {
        let menu = NSMenu()
        if let resumo {
            item.button?.title = " \(resumo.abertas)"
            let tarefas = NSMenuItem(title: "Hoje: \(resumo.abertas) abertas, \(resumo.concluidas) concluídas", action: nil, keyEquivalent: "")
            tarefas.isEnabled = false
            menu.addItem(tarefas)
            if resumo.semInternet {
                menu.addItem(NSMenuItem(title: semServico, action: nil, keyEquivalent: ""))
            } else if let proximo = resumo.proximo {
                let texto = proximo.titulo.map { "\($0) · \(proximo.inicio)" } ?? "Próximo compromisso · \(proximo.inicio)"
                let compromisso = NSMenuItem(title: texto, action: nil, keyEquivalent: "")
                compromisso.isEnabled = false
                menu.addItem(compromisso)
                if let copiado = proximo.copiado {
                    let aviso = NSMenuItem(title: "\(semServico) · cópia: \(copiado)", action: nil, keyEquivalent: "")
                    aviso.isEnabled = false
                    menu.addItem(aviso)
                }
            }
            menu.addItem(.separator())
            let abrir = NSMenuItem(title: "Abrir", action: #selector(abrirApp), keyEquivalent: "")
            abrir.target = self
            menu.addItem(abrir)
        } else {
            item.button?.title = ""
            let entrar = NSMenuItem(title: "Entrar", action: #selector(abrirApp), keyEquivalent: "")
            entrar.target = self
            menu.addItem(entrar)
        }
        item.menu = menu
    }

    @objc private func abrirApp() { abrir() }
}
