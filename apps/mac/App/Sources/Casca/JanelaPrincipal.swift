import AppKit
import WebKit

@MainActor
final class JanelaPrincipal: NSWindow {
    static let tamanhoMinimo = NSSize(width: 900, height: 600)
    private var moldura: MolduraDaJanela?
    #if ENSAIO
        // O roteiro pode conferir o foco sem tomar o teclado de quem usa o Mac.
        var comoAtivaNoEnsaio = false
        override var isKeyWindow: Bool { comoAtivaNoEnsaio || super.isKeyWindow }
        override var isMainWindow: Bool { comoAtivaNoEnsaio || super.isMainWindow }
    #endif

    func instalarAparencia(para pagina: WKWebView) -> NSMenuItem? {
        moldura = MolduraDaJanela(janela: self, pagina: pagina)
        return moldura?.itemDeTransparencia
    }

    func substituir(_ anterior: WKWebView, por nova: WKWebView) {
        if let moldura {
            moldura.substituir(anterior, por: nova)
        } else if contentView === anterior {
            contentView = nova
            makeFirstResponder(nova)
        }
    }

    static func montar(nome: String, conteudo: NSView, autosave: NSWindow.FrameAutosaveName?) -> JanelaPrincipal {
        let janela = JanelaPrincipal(
            contentRect: conteudo.frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        janela.title = nome
        janela.contentMinSize = tamanhoMinimo
        janela.collectionBehavior.insert(.fullScreenPrimary)
        janela.isReleasedWhenClosed = false
        janela.contentView = conteudo
        janela.center()

        if let autosave {
            janela.setFrameAutosaveName(autosave)
            janela.setFrameUsingName(autosave)
            let minimo = janela.frameRect(forContentRect: NSRect(origin: .zero, size: janela.contentMinSize)).size
            var frame = janela.frame
            frame.size.width = max(minimo.width, frame.width)
            frame.size.height = max(minimo.height, frame.height)
            janela.setFrame(enquadrar(frame, em: NSScreen.screens.map(\.visibleFrame), minimo: minimo), display: false)
        }

        return janela
    }

    static func enquadrar(_ salvo: NSRect, em telas: [NSRect], minimo: NSSize = .zero) -> NSRect {
        func area(_ tela: NSRect) -> CGFloat {
            let intersecao = tela.intersection(salvo)
            return intersecao.isNull ? 0 : intersecao.width * intersecao.height
        }

        guard let primeira = telas.first else { return salvo }
        let tela = telas.dropFirst().reduce(primeira) { area($1) > area($0) ? $1 : $0 }
        let largura = max(minimo.width, min(salvo.width, tela.width))
        let altura = max(minimo.height, min(salvo.height, tela.height))
        return NSRect(
            x: max(tela.minX, min(salvo.minX, tela.maxX - largura)),
            y: min(tela.maxY - altura, max(salvo.minY, tela.minY)),
            width: largura, height: altura)
    }
}
