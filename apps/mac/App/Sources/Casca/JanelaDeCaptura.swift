import AppKit
import WebKit

/// Uma janela e um identificador por rascunho; o texto nunca vai ao armazenamento nativo.
@MainActor
final class JanelaDeCaptura: NSObject, NSWindowDelegate {
    private static let semChave = "Falta liberar a chave da cópia deste Mac, em Ajustes."
    private weak var casca: Casca?
    private let janela: NSWindow
    let texto = NSTextView()
    let aviso = NSTextField(labelWithString: "")
    private let salvar = NSButton(title: "Guardar", target: nil, action: nil)
    private var titular: String?
    private var identificador = UUID().uuidString.lowercased()
    private var pedido = 0
    private var anterior: NSRunningApplication?

    init(casca: Casca) {
        self.casca = casca
        janela = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 440, height: 250),
            styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init()
        janela.title = "Capturar"
        janela.isReleasedWhenClosed = false
        janela.isRestorable = false
        janela.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        janela.delegate = self
        let rolagem = NSScrollView()
        rolagem.hasVerticalScroller = true
        rolagem.borderType = .bezelBorder
        texto.isRichText = false
        texto.isAutomaticQuoteSubstitutionEnabled = false
        rolagem.documentView = texto
        aviso.lineBreakMode = .byWordWrapping
        salvar.target = self
        salvar.action = #selector(guardar)
        salvar.keyEquivalent = "\r"
        let conteudo = NSStackView(views: [rolagem, aviso, salvar])
        conteudo.orientation = .vertical
        conteudo.alignment = .leading
        conteudo.spacing = 10
        conteudo.edgeInsets = NSEdgeInsets(top: 18, left: 18, bottom: 18, right: 18)
        conteudo.translatesAutoresizingMaskIntoConstraints = false
        janela.contentView?.addSubview(conteudo)
        if let base = janela.contentView {
            NSLayoutConstraint.activate([
                conteudo.leadingAnchor.constraint(equalTo: base.leadingAnchor),
                conteudo.trailingAnchor.constraint(equalTo: base.trailingAnchor),
                conteudo.topAnchor.constraint(equalTo: base.topAnchor),
                conteudo.bottomAnchor.constraint(equalTo: base.bottomAnchor),
                rolagem.widthAnchor.constraint(equalTo: conteudo.widthAnchor, constant: -36),
                rolagem.heightAnchor.constraint(greaterThanOrEqualToConstant: 130),
                aviso.widthAnchor.constraint(equalTo: rolagem.widthAnchor),
            ])
        }
        janela.center()
    }

    func abrir() {
        guard let casca, let conta = casca.conta, !casca.resumoBloqueado || casca.chaveDaCopiaPresa,
              !casca.terminandoSaida else {
            casca?.abrirEntradaDaCaptura?()
            return
        }
        if titular != conta { limpar(); titular = conta }
        anterior = NSWorkspace.shared.frontmostApplication
        if texto.isEditable { aviso.stringValue = casca.resumoBloqueado ? Self.semChave : "" }
        janela.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        janela.makeFirstResponder(texto)
    }

    func bloquear() {
        pedido += 1
        janela.orderOut(nil)
        limpar()
        titular = nil
    }

    private func limpar() {
        texto.string = ""
        identificador = UUID().uuidString.lowercased()
        salvar.isEnabled = true
        texto.isEditable = true
        aviso.stringValue = ""
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard salvar.isEnabled else { return false }
        guard !texto.string.isEmpty else { limpar(); return true }
        let alerta = NSAlert()
        alerta.messageText = "Manter o texto da captura?"
        alerta.informativeText = "Ele fica apenas na memória enquanto o aplicativo estiver aberto."
        alerta.addButton(withTitle: "Manter")
        alerta.addButton(withTitle: "Continuar editando")
        alerta.addButton(withTitle: "Descartar")
        switch alerta.runModal() {
        case .alertFirstButtonReturn: return true
        case .alertThirdButtonReturn: limpar(); return true
        default: return false
        }
    }

    func permitirEncerramento() -> Bool {
        guard !texto.string.isEmpty else { return true }
        let alerta = NSAlert()
        alerta.messageText = "Descartar o texto da captura?"
        alerta.informativeText = "Ao encerrar o aplicativo, o rascunho que está só na memória será perdido."
        alerta.addButton(withTitle: "Continuar editando")
        alerta.addButton(withTitle: "Descartar e encerrar")
        return alerta.runModal() == .alertSecondButtonReturn
    }

    @objc func guardar() {
        guard let casca, let titular, casca.conta == titular,
              !casca.resumoBloqueado || casca.chaveDaCopiaPresa,
              !casca.terminandoSaida else { bloquear(); casca?.abrirEntradaDaCaptura?(); return }
        guard !casca.resumoBloqueado else { aviso.stringValue = Self.semChave; return }
        let escrito = texto.string
        guard !escrito.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            aviso.stringValue = "Escreva algo para guardar."; return
        }
        pedido += 1
        let vez = pedido
        let pagina = casca.webView
        salvar.isEnabled = false
        texto.isEditable = false
        aviso.stringValue = "Guardando…"
        let prazo = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.pedido == vez else { return }
                self.pedido += 1
                self.salvar.isEnabled = true
                self.aviso.stringValue = "Ainda não houve confirmação. Seu texto continua aqui; tente novamente."
            }
        }
        pagina.callAsyncJavaScript(
            "return typeof window.capturaNativa === 'function' && await window.capturaNativa(conta, id, texto);",
            arguments: ["conta": titular, "id": identificador, "texto": escrito], in: nil, in: .page
        ) { [weak self, weak casca] resposta in
            guard let self, let casca, self.pedido == vez else { return }
            prazo.invalidate()
            self.salvar.isEnabled = true
            self.texto.isEditable = true
            let atual = casca.webView === pagina && casca.conta == titular && !casca.terminandoSaida
            if atual, (try? resposta.get()) as? String == "copia_trancada" {
                self.aviso.stringValue = Self.semChave
                return
            }
            guard atual, !casca.resumoBloqueado, (try? resposta.get()) as? Bool == true else {
                self.aviso.stringValue = "Não foi possível confirmar a guarda. Seu texto continua aqui."
                return
            }
            self.janela.orderOut(nil)
            self.limpar()
            if let anterior = self.anterior, anterior != NSRunningApplication.current {
                anterior.activate(options: [])
            }
        }
    }
}
