import AppKit
import ShellKit

/// Barra de menus, adaptada do app anterior (ver `docs/origem.md`). Só leva o que o app faz:
/// atalho sem ação confunde quem usa.
@MainActor
enum MenuPrincipal {
    /// `canalDeTeste` nulo: o app não procura versão, e o menu não oferece.
    static func montar(nome: String, comVitrine: Bool, transparencia: NSMenuItem?, canalDeTeste: Bool? = nil, temWidget: Bool = false)
        -> NSMenu
    {
        let principal = NSMenu()
        let menus = [
            app(nome, canalDeTeste, temWidget), arquivo(), editar(), visualizar(transparencia), ir(comVitrine), comandos(), janela(),
        ]
        for menu in menus {
            let item = NSMenuItem()
            item.submenu = menu
            // Sem comando, o menu não aparece: antes da entrada não há o que executar.
            item.isHidden = menu.title == tituloDosComandos
            principal.addItem(item)
            if menu.title == "Janela" { NSApp.windowsMenu = menu }
        }
        return principal
    }

    private static func app(_ nome: String, _ canalDeTeste: Bool?, _ temWidget: Bool) -> NSMenu {
        let menu = NSMenu(title: nome)
        item(menu, "Sobre o \(nome)", #selector(Aplicativo.sobre(_:)))
        if let canalDeTeste {
            item(menu, "Procurar atualizações…", #selector(Aplicativo.procurarAtualizacoes(_:)))
            item(menu, "Receber versões de teste", #selector(Aplicativo.alternarCanalDeTeste(_:)))
            menu.items.last?.state = canalDeTeste ? .on : .off
        }
        menu.addItem(.separator())
        item(menu, "Capturar…", #selector(Aplicativo.capturar(_:)))
        item(menu, "Ajustes da captura…", #selector(Aplicativo.ajustesDaCaptura(_:)))
        if temWidget { item(menu, "Ajustes do widget…", #selector(Aplicativo.ajustesDoWidget(_:))) }
        item(menu, "Sair da conta…", #selector(Aplicativo.sairDaConta(_:)))
        menu.addItem(.separator())
        item(menu, "Ocultar \(nome)", #selector(NSApplication.hide(_:)), "h")
        item(menu, "Ocultar outros", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option])
        item(menu, "Mostrar tudo", #selector(NSApplication.unhideAllApplications(_:)))
        menu.addItem(.separator())
        item(menu, "Encerrar \(nome)", #selector(NSApplication.terminate(_:)), "q")
        return menu
    }

    private static func arquivo() -> NSMenu {
        let menu = NSMenu(title: "Arquivo")
        item(menu, "Fechar janela", #selector(NSWindow.performClose(_:)), "w")
        return menu
    }

    /// Sem este menu, ⌘C e ⌘V não chegam aos campos da página.
    private static func editar() -> NSMenu {
        let menu = NSMenu(title: "Editar")
        item(menu, "Desfazer", Selector(("undo:")), "z")
        item(menu, "Refazer", Selector(("redo:")), "z", [.command, .shift])
        menu.addItem(.separator())
        item(menu, "Recortar", #selector(NSText.cut(_:)), "x")
        item(menu, "Copiar", #selector(NSText.copy(_:)), "c")
        item(menu, "Colar", #selector(NSText.paste(_:)), "v")
        item(menu, "Selecionar tudo", #selector(NSText.selectAll(_:)), "a")
        return menu
    }

    private static func visualizar(_ transparencia: NSMenuItem?) -> NSMenu {
        let menu = NSMenu(title: "Visualizar")
        item(menu, "Recarregar", #selector(Aplicativo.recarregar(_:)), "r")
        menu.addItem(.separator())
        item(menu, "Tamanho real", #selector(Aplicativo.tamanhoReal(_:)), "0")
        item(menu, "Ampliar", #selector(Aplicativo.ampliar(_:)), "+")
        item(menu, "Reduzir", #selector(Aplicativo.reduzir(_:)), "-")
        menu.addItem(.separator())
        item(menu, "Entrar em tela cheia", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])
        if let transparencia {
            menu.addItem(.separator())
            menu.addItem(transparencia)
        }
        return menu
    }

    private static func ir(_ comVitrine: Bool) -> NSMenu {
        let menu = NSMenu(title: "Ir")
        item(menu, "Painel", #selector(Aplicativo.abrirPainel(_:)), "1")
        // Os exemplos da vitrine são para conferir a interface, não para quem usa o app.
        if comVitrine { item(menu, "Vitrine de componentes", #selector(Aplicativo.abrirVitrine(_:))) }
        return menu
    }

    private static let tituloDosComandos = "Comandos"

    private static func comandos() -> NSMenu { NSMenu(title: tituloDosComandos) }

    /// Os mesmos comandos e as mesmas combinações da tela, inclusive as trocadas pela pessoa.
    static func atualizarComandos(_ comandos: [ComandoDoMenu]) {
        guard let item = NSApp.mainMenu?.items.first(where: { $0.submenu?.title == tituloDosComandos }),
            let menu = item.submenu
        else { return }
        menu.removeAllItems()
        for comando in comandos {
            let (tecla, modificadores) = atalhoDoMenu(comando.atalho)
            let novo = menu.addItem(
                withTitle: comando.nome, action: #selector(Aplicativo.executarComando(_:)), keyEquivalent: tecla)
            novo.keyEquivalentModifierMask = modificadores
            novo.representedObject = comando.id
        }
        item.isHidden = comandos.isEmpty
    }

    private static let teclasDoMenu: [String: String] = [
        "Enter": "\r", "Space": " ", "Tab": "\t", "Backspace": "\u{8}", "Delete": "\u{7f}",
        "Comma": ",", "Period": ".", "Slash": "/", "Minus": "-", "Equal": "=", "BracketLeft": "[",
        "BracketRight": "]", "Semicolon": ";", "Quote": "'", "Backslash": "\\", "Backquote": "`",
        "ArrowUp": "\u{F700}", "ArrowDown": "\u{F701}", "ArrowLeft": "\u{F702}", "ArrowRight": "\u{F703}",
    ]

    /// `Alt+Shift+KeyT` vira a tecla `t` com Option e Shift. O que o menu não souber fica sem atalho.
    private static func atalhoDoMenu(_ atalho: String?) -> (String, NSEvent.ModifierFlags) {
        var partes = (atalho ?? "").split(separator: "+").map(String.init)
        guard let codigo = partes.popLast() else { return ("", []) }
        var modificadores: NSEvent.ModifierFlags = []
        for parte in partes {
            switch parte {
            case "Ctrl": modificadores.insert(.control)
            case "Alt": modificadores.insert(.option)
            case "Shift": modificadores.insert(.shift)
            default: modificadores.insert(.command)
            }
        }
        if codigo.hasPrefix("Key") { return (codigo.dropFirst(3).lowercased(), modificadores) }
        if codigo.hasPrefix("Digit") { return (String(codigo.dropFirst(5)), modificadores) }
        guard let tecla = teclasDoMenu[codigo] else { return ("", []) }
        return (tecla, modificadores)
    }

    private static func janela() -> NSMenu {
        let menu = NSMenu(title: "Janela")
        item(menu, "Minimizar", #selector(NSWindow.performMiniaturize(_:)), "m")
        item(menu, "Zoom", #selector(NSWindow.performZoom(_:)))
        menu.addItem(.separator())
        item(menu, "Trazer tudo para a frente", #selector(NSApplication.arrangeInFront(_:)))
        return menu
    }

    private static func item(
        _ menu: NSMenu, _ titulo: String, _ acao: Selector, _ tecla: String = "",
        _ modificadores: NSEvent.ModifierFlags = .command
    ) {
        menu.addItem(withTitle: titulo, action: acao, keyEquivalent: tecla)
            .keyEquivalentModifierMask = modificadores
    }
}
