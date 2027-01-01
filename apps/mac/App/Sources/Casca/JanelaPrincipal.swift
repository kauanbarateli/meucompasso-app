import AppKit
import WebKit

@MainActor
final class JanelaPrincipal: NSWindow {
    static let tamanhoMinimo = NSSize(width: 900, height: 600)
    private var moldura: MolduraDaJanela?
    // Interruptor de ensaio não vai no app de quem usa.
    #if ENSAIO
        /// Só o ensaio liga, para conferir o foco sem tomar o teclado de quem usa o Mac. Desligado, a
        /// resposta é a do AppKit.
        nonisolated(unsafe) var comoAtivaNoEnsaio = false

        // O WebKit pergunta isto fora de qualquer tarefa. Preso ao ator principal, o membro sobrescrito
        // confere quem chama e derruba o app: por isso os dois ficam fora dele, e sem `super`.
        nonisolated override var isKeyWindow: Bool { comoAtivaNoEnsaio || doAppKit("isKeyWindow") }
        nonisolated override var isMainWindow: Bool { comoAtivaNoEnsaio || doAppKit("isMainWindow") }

        /// A implementação do próprio AppKit, chamada direto.
        private nonisolated func doAppKit(_ nome: String) -> Bool {
            typealias Pergunta = @convention(c) (AnyObject, Selector) -> ObjCBool
            let seletor = NSSelectorFromString(nome)
            guard let original = class_getMethodImplementation(NSWindow.self, seletor) else { return false }
            return unsafeBitCast(original, to: Pergunta.self)(self, seletor).boolValue
        }
    #endif

    override func becomeKey() {
        super.becomeKey()
        moldura?.atualizarTitulo(self, comFoco: true)
    }

    override func resignKey() {
        super.resignKey()
        moldura?.atualizarTitulo(self, comFoco: false)
    }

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

        var frame = janela.frame
        if let autosave {
            // O leitor nativo também enquadra pela tela física, antes da área informada.
            if let salvo = UserDefaults.standard.object(forKey: "NSWindow Frame \(autosave)") {
                if let quadro = quadroGravado(salvo) {
                    frame = quadro
                } else {
                    NSWindow.removeFrame(usingName: autosave)
                }
            }
            janela.setFrameAutosaveName(autosave)
        }

        let minimo = janela.frameRect(forContentRect: NSRect(origin: .zero, size: janela.contentMinSize)).size
        frame.size.width = max(minimo.width, frame.width)
        frame.size.height = max(minimo.height, frame.height)
        janela.setFrame(enquadrar(frame, em: telas, minimo: minimo), display: false)
        return janela
    }

    private static func quadroGravado(_ valor: Any) -> NSRect? {
        guard let descritor = valor as? String else { return nil }
        let partes = descritor.split(whereSeparator: \.isWhitespace)
        let numeros = partes.compactMap { Int32($0) }
        guard partes.count == 8, numeros.count == 8 else { return nil }

        guard [0, 4].allSatisfy({ indice in
            let largura = Int64(numeros[indice + 2])
            let altura = Int64(numeros[indice + 3])
            return largura > 0 && altura > 0 &&
                Int64(numeros[indice]) + largura <= Int64(Int32.max) &&
                Int64(numeros[indice + 1]) + altura <= Int64(Int32.max)
        }) else { return nil }
        return NSRect(x: CGFloat(numeros[0]), y: CGFloat(numeros[1]),
                      width: CGFloat(numeros[2]), height: CGFloat(numeros[3]))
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
