#if ENSAIO
    import AppKit

    @MainActor
    final class EnsaioDaJanela: NSObject, NSWindowDelegate {
        private var fundo: NSWindow?
        private var entradasEmTelaCheia = 0
        private var saidasDaTelaCheia = 0

        func windowDidEnterFullScreen(_ notificacao: Notification) { entradasEmTelaCheia += 1 }
        func windowDidExitFullScreen(_ notificacao: Notification) { saidasDaTelaCheia += 1 }

        func cumprir(_ comando: String?, valor: String?, janela: NSWindow) async -> [String: Any] {
            switch comando {
            case "ativar":
                janela.makeKeyAndOrderFront(nil)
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
                    "opaca": janela.isOpaque,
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
                janela.titleVisibility = valor == "oculto" ? .hidden : .visible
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
