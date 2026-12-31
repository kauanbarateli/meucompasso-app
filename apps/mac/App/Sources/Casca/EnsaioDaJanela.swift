#if ENSAIO
    import AppKit
    import Combine
    import WebKit

    @MainActor
    final class EnsaioDaJanela: NSObject, NSWindowDelegate {
        static var modo = "sistema"
        static var notificar: (@MainActor @Sendable () -> Void)?
        static let fonte = FonteDeAcessibilidadeDaJanela(ler: {
            switch modo {
            case "normal": return AcessibilidadeDaJanela()
            case "contraste": return AcessibilidadeDaJanela(aumentarContraste: true)
            case "reduzir": return AcessibilidadeDaJanela(reduzirTransparencia: true)
            default: return FonteDeAcessibilidadeDaJanela.sistema.ler()
            }
        }, observar: { acao in
            notificar = acao
            return AnyCancellable {}
        })
        private var apoioDeFoco: NSWindow?
        private var fundo: NSWindow?
        private var entradasEmTelaCheia = 0
        private var saidasDaTelaCheia = 0

        func windowDidEnterFullScreen(_ notificacao: Notification) { entradasEmTelaCheia += 1 }
        func windowDidExitFullScreen(_ notificacao: Notification) { saidasDaTelaCheia += 1 }

        func cumprir(_ comando: String?, valor: String?, janela: NSWindow) async -> [String: Any] {
            switch comando {
            case "acesso":
                Self.modo = valor ?? "sistema"
                Self.notificar?()
            case "preparar":
                guard let monitor = janela.screen ?? NSScreen.main else { return ["erro":"sem tela"] }
                let area = monitor.visibleFrame
                let largura = min(1260, area.width - 54), altura = min(820, area.height - 54)
                janela.setFrame(NSRect(x: (area.midX - largura / 2).rounded(), y: (area.midY - altura / 2).rounded(), width: largura, height: altura), display: true)
                janela.animationBehavior = .none
                return ["sistema": ProcessInfo.processInfo.operatingSystemVersionString, "monitor": NSStringFromRect(area), "reduz": NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency, "contraste": NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast, "camadas":janela.contentView?.subviews.map {String(describing: type(of:$0)) + ":" + String(describing: $0.alphaValue)} ?? []]
            case "inativa":
                let outra = apoioDeFoco ?? NSWindow(contentRect: NSRect(x:2,y:2,width:120,height:45), styleMask: [.titled], backing: .buffered, defer: false)
                apoioDeFoco = outra
                outra.title = "Auxiliar"
                outra.makeKeyAndOrderFront(nil)
                outra.makeMain()
                outra.makeKey()
            case "texto":
                guard let apoio = fundo, let base = apoio.contentView else { return ["feito":false] }
                base.subviews.forEach { $0.removeFromSuperview() }
                if valor == "acho" {
                    for i in 0..<30 {
                        let label = NSTextField(labelWithString: String(repeating:"FAROL AZUL  716   ", count:6))
                        label.font = .boldSystemFont(ofSize: 33)
                        label.textColor = apoio.backgroundColor.greenComponent < 0.3 ? .white : .black
                        label.frame = NSRect(x:0,y:base.bounds.maxY-41-CGFloat(i)*48,width:base.bounds.width,height:41)
                        base.addSubview(label)
                    }
                }
            case "amostras":
                guard let raiz = janela.contentView else { return ["feito":false] }
                for (i,m) in [NSVisualEffectView.Material.underWindowBackground, .sidebar, .hudWindow, .popover, .titlebar, .fullScreenUI, .underPageBackground, .sheet, .windowBackground, .menu, .contentBackground].enumerated() {
                    let v = NSVisualEffectView(frame:NSRect(x:CGFloat(i)*74,y:20,width:74,height:100))
                    v.blendingMode = .behindWindow
                    v.state = .active
                    v.material = m
                    raiz.addSubview(v)
                }
            case "sem-tinta":
                if #available(macOS 26, *) {
                    for view in janela.contentView?.subviews.first?.subviews ?? [] {
                        if let glass = view as? NSGlassEffectView { glass.isHidden = true }
                    }
                }
            case "publica":
                guard let base = janela.contentView,
                    let page = base.subviews.compactMap({$0 as? WKWebView}).first else { return ["erro":"pagina"] }
                page.underPageBackgroundColor = .clear
                page.alphaValue = 1
                base.subviews.first?.isHidden = true
                return ["opaca":page.isOpaque, "alfa":page.alphaValue,"cor":page.underPageBackgroundColor.alphaComponent]
            case "ativar":
                apoioDeFoco?.orderOut(nil)
                janela.makeKeyAndOrderFront(nil)
                janela.makeMain()
                janela.makeKey()
                NSApp.activate(ignoringOtherApps: true)
            case "estado":
                let tema: String
                switch janela.appearance?.name {
                case .darkAqua: tema = "grafite"
                case .aqua: tema = "claro"
                default: tema = "sistema"
                }
                return [
                    "numero": janela.windowNumber,
                    "opaca": janela.isOpaque,"ativa": NSApp.isActive,"chave":janela.isKeyWindow, "principal":janela.isMainWindow, "oculto":janela.titleVisibility == .hidden,
                    "largura": janela.frame.width,
                    "faixa": janela.frame.height - janela.contentLayoutRect.height,
                    "tema": tema,
                    "telaCheia": janela.styleMask.contains(.fullScreen),
                    "entrouEmTelaCheia": entradasEmTelaCheia,
                    "saiuDaTelaCheia": saidasDaTelaCheia,
                ]
            case "fundo":
                guard let valor, valor.count == 6, let rgb = UInt32(valor, radix: 16) else {
                    return ["feito": false]
                }
                colocarFundo(rgb, atrasDe: janela)
            case "capturarJuntas":
                guard #available(macOS 14.4, *), let fundo else {
                    return ["erro": "O ensaio precisa de uma janela de fundo e do ScreenCaptureKit."]
                }
                do {
                    return try await CapturaDaJanelaDeEnsaio.capturar(
                        janela: janela.windowNumber, fundo: fundo.windowNumber,
                        faixa: janela.frame.height - janela.contentLayoutRect.height)
                } catch {
                    return ["erro": "Captura das duas janelas recusada: \(error)"]
                }
            case "titulo":
                let textos = janela.contentView?.subviews.flatMap { $0.subviews }.compactMap { $0 as? NSTextField } ?? []
                if !textos.isEmpty && !janela.isKeyWindow {
                    textos.forEach { $0.isHidden = valor == "oculto" }
                } else {
                    janela.titleVisibility = valor == "oculto" ? .hidden : .visible
                }
            case "alternarTelaCheia":
                janela.toggleFullScreen(nil)
            default:
                return ["feito": false]
            }
            return ["feito": true]
        }

        private func colocarFundo(_ rgb: UInt32, atrasDe janela: NSWindow) {
            let quadro = janela.frame.insetBy(dx: -24, dy: -24)
            let apoio = fundo ?? NSWindow(contentRect: quadro, styleMask: [.borderless], backing: .buffered, defer: false)
            fundo = apoio
            apoio.isOpaque = true
            apoio.hasShadow = false
            apoio.ignoresMouseEvents = true
            apoio.collectionBehavior = [.transient, .ignoresCycle]
            apoio.setFrame(quadro, display: false)
            apoio.backgroundColor = NSColor(
                srgbRed: CGFloat((rgb >> 16) & 255) / 255,
                green: CGFloat((rgb >> 8) & 255) / 255,
                blue: CGFloat(rgb & 255) / 255,
                alpha: 1)
            apoio.order(.below, relativeTo: janela.windowNumber)
        }
    }
#endif
