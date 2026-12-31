import AppKit
import WebKit

@MainActor
final class MolduraDaJanela {
    private let raiz = NSView()
    private let faixa = NSView()
    private let fundo = NSVisualEffectView()
    private let nomeSemFoco = NSTextField(labelWithString: "")
    private let aparencia: AparenciaDaJanela
    private let ponte: PonteDeAparencia
    private let guia: NSLayoutGuide
    private weak var pagina: WKWebView?

    var itemDeTransparencia: NSMenuItem { aparencia.item }

    init?(janela: NSWindow, pagina: WKWebView) {
        janela.styleMask.insert(.fullSizeContentView)
        janela.titlebarAppearsTransparent = true
        janela.contentView = raiz
        guard let guia = janela.contentLayoutGuide as? NSLayoutGuide else {
            janela.styleMask.remove(.fullSizeContentView)
            janela.titlebarAppearsTransparent = false
            janela.contentView = pagina
            return nil
        }
        self.guia = guia
        // Difunde também o que fica atrás do título. A página continua abaixo
        // da barra, mas o material não desaparece quando a janela perde o foco.
        fundo.translatesAutoresizingMaskIntoConstraints = false
        fundo.material = .sidebar
        fundo.blendingMode = .behindWindow
        fundo.state = .active
        // Mesmo se o material for opaco, 28% dos 18% sob a página
        // deixam passar a cor de trás. No modo sólido o fundo fica oculto.
        fundo.alphaValue = 0.72
        raiz.addSubview(fundo)
        faixa.clipsToBounds = true
        faixa.translatesAutoresizingMaskIntoConstraints = false
        raiz.addSubview(faixa)
        let minimo = JanelaPrincipal.tamanhoMinimo
        let alturaDaBarra = janela.frame.height - janela.contentLayoutRect.height
        // Com a moldura, o conteúdo do AppKit inclui o título, e o da página começa abaixo dele.
        let minimoComBarra = NSSize(width: minimo.width, height: minimo.height + alturaDaBarra)
        janela.contentMinSize = minimoComBarra
        NSLayoutConstraint.activate([
            raiz.widthAnchor.constraint(greaterThanOrEqualToConstant: minimoComBarra.width),
            raiz.heightAnchor.constraint(greaterThanOrEqualToConstant: minimoComBarra.height),
            faixa.leadingAnchor.constraint(equalTo: raiz.leadingAnchor),
            faixa.trailingAnchor.constraint(equalTo: raiz.trailingAnchor),
            faixa.topAnchor.constraint(equalTo: raiz.topAnchor),
            faixa.bottomAnchor.constraint(equalTo: guia.topAnchor),
            fundo.topAnchor.constraint(equalTo: raiz.topAnchor),
            fundo.leadingAnchor.constraint(equalTo: raiz.leadingAnchor),
            fundo.trailingAnchor.constraint(equalTo: raiz.trailingAnchor),
            fundo.bottomAnchor.constraint(equalTo: raiz.bottomAnchor),
        ])
        aparencia = AparenciaDaJanela(janela: janela, faixa: faixa, fonte: FonteDeAcessibilidadeDaJanela(ler: { AcessibilidadeDaJanela() }, observar: FonteDeAcessibilidadeDaJanela.sistema.observar))
        ponte = PonteDeAparencia(aparencia: aparencia)
        // O AppKit esmaece o título ao perder o foco. Mostramos o mesmo
        // nome nessa faixa sem criar um segundo título para o VoiceOver.
        nomeSemFoco.setAccessibilityElement(false)
        nomeSemFoco.font = .systemFont(ofSize: NSFont.systemFontSize, weight: .semibold)
        nomeSemFoco.textColor = .labelColor
        nomeSemFoco.translatesAutoresizingMaskIntoConstraints = false
        faixa.addSubview(nomeSemFoco)
        nomeSemFoco.centerYAnchor.constraint(equalTo: faixa.centerYAnchor).isActive = true
        if #available(macOS 26, *) {
            nomeSemFoco.leadingAnchor.constraint(equalTo: faixa.leadingAnchor, constant: 84).isActive = true
        } else {
            nomeSemFoco.centerXAnchor.constraint(equalTo: faixa.centerXAnchor).isActive = true
        }
        atualizarTitulo(janela, comFoco: janela.isKeyWindow)
        instalar(pagina)
    }

    func atualizarTitulo(_ janela: NSWindow, comFoco: Bool) {
        nomeSemFoco.stringValue = janela.title
        nomeSemFoco.isHidden = comFoco
        janela.titleVisibility = comFoco ? .visible : .hidden
    }

    func substituir(_ anterior: WKWebView, por nova: WKWebView) {
        guard pagina === anterior else { return }
        instalar(nova)
    }

    private func instalar(_ nova: WKWebView) {
        aparencia.acompanhar(pagina: nova, fundo: fundo)
        ponte.preparar(nova)
        pagina?.removeFromSuperview()
        pagina = nova
        nova.translatesAutoresizingMaskIntoConstraints = false
        raiz.addSubview(nova)
        NSLayoutConstraint.activate([
            nova.leadingAnchor.constraint(equalTo: raiz.leadingAnchor),
            nova.trailingAnchor.constraint(equalTo: raiz.trailingAnchor),
            nova.bottomAnchor.constraint(equalTo: raiz.bottomAnchor),
            nova.topAnchor.constraint(equalTo: guia.topAnchor),
        ])
        raiz.window?.makeFirstResponder(nova)
    }
}
