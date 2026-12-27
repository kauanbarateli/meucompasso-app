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
        let quadro = frame
        moldura = MolduraDaJanela(janela: self, pagina: pagina)
        // O AppKit recalcula o quadro ao passar a desenhar sob a barra do título.
        setFrame(quadro, display: false)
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

    static func montar(
        nome: String, conteudo: NSView, autosave: NSWindow.FrameAutosaveName?,
        telas: [NSRect] = NSScreen.screens.map(\.visibleFrame)
    ) -> JanelaPrincipal {
        let janela = JanelaPrincipal(
            contentRect: conteudo.frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        janela.title = nome
        janela.contentMinSize = tamanhoMinimo
        janela.collectionBehavior.insert(.fullScreenPrimary)
        janela.isReleasedWhenClosed = false
        janela.isRestorable = false
        janela.contentView = conteudo
        janela.center()

        if let autosave {
            // O leitor nativo pressupõe um quadro bem-formado e pode lançar uma exceção.
            if let salvo = UserDefaults.standard.object(forKey: "NSWindow Frame \(autosave)"),
                !quadroGravadoValido(salvo)
            {
                NSWindow.removeFrame(usingName: autosave)
            }
            janela.setFrameAutosaveName(autosave)
            janela.setFrameUsingName(autosave)
            let minimo = janela.frameRect(forContentRect: NSRect(origin: .zero, size: janela.contentMinSize)).size
            var frame = janela.frame
            frame.size.width = max(minimo.width, frame.width)
            frame.size.height = max(minimo.height, frame.height)
            janela.setFrame(enquadrar(frame, em: telas, minimo: minimo), display: false)
        }

        return janela
    }

    private static func quadroGravadoValido(_ valor: Any) -> Bool {
        guard let descritor = valor as? String else { return false }
        let partes = descritor.split(whereSeparator: \.isWhitespace)
        let numeros = partes.compactMap { Int32($0) }
        guard partes.count == 8, numeros.count == 8 else { return false }

        return [0, 4].allSatisfy { indice in
            let largura = Int64(numeros[indice + 2])
            let altura = Int64(numeros[indice + 3])
            return largura > 0 && altura > 0 &&
                Int64(numeros[indice]) + largura <= Int64(Int32.max) &&
                Int64(numeros[indice + 1]) + altura <= Int64(Int32.max)
        }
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
