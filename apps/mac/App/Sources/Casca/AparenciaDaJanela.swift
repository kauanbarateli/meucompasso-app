import AppKit
import Combine

enum TemaDaJanela: String {
    case claro, grafite, sistema

    @MainActor var aparencia: NSAppearance? {
        switch self {
        case .claro: NSAppearance(named: .aqua)
        case .grafite: NSAppearance(named: .darkAqua)
        case .sistema: nil
        }
    }
}

struct AcessibilidadeDaJanela {
    var reduzirTransparencia = false
    var aumentarContraste = false
    var reduzirMovimento = false
}

@MainActor
struct FonteDeAcessibilidadeDaJanela {
    let ler: () -> AcessibilidadeDaJanela
    let observar: (@escaping @MainActor @Sendable () -> Void) -> AnyCancellable

    static let sistema = Self(
        ler: {
            let sistema = NSWorkspace.shared
            return AcessibilidadeDaJanela(
                reduzirTransparencia: sistema.accessibilityDisplayShouldReduceTransparency,
                aumentarContraste: sistema.accessibilityDisplayShouldIncreaseContrast,
                reduzirMovimento: sistema.accessibilityDisplayShouldReduceMotion)
        },
        observar: { mudou in
            NSWorkspace.shared.notificationCenter
                .publisher(for: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification)
                .sink { @Sendable _ in Task { @MainActor in mudou() } }
        })
}

@MainActor
final class AparenciaDaJanela: NSObject, NSMenuItemValidation {
    private static let chave = "TransparenciaDaJanela"
    private weak var janela: NSWindow?
    private let preferencias: UserDefaults
    private let fonte: FonteDeAcessibilidadeDaJanela
    private let vidro: NSView?
    private weak var pagina: NSView?
    private weak var fundo: NSVisualEffectView?
    private var observacao: AnyCancellable?
    private var motivo: String?
    private var movimentoDaConta = false
    var aoMudarDisponibilidade: ((Bool) -> Void)?
    var aoPedirTransparencia: ((Bool) -> Void)?
    let item = NSMenuItem(title: "Transparência", action: #selector(alternar(_:)), keyEquivalent: "")

    init(
        janela: NSWindow, faixa: NSView, preferencias: UserDefaults = .standard,
        fonte: FonteDeAcessibilidadeDaJanela = .sistema, vidroDisponivel: Bool = true
    ) {
        self.janela = janela
        self.preferencias = preferencias
        self.fonte = fonte
        #if compiler(>=6.2)
            if #available(macOS 26, *), vidroDisponivel {
                let material = NSGlassEffectView(frame: faixa.bounds)
                material.style = .regular
                material.cornerRadius = 0
                // A tinta do vidro varia com a ativação da janela. A base do título
                // acompanha só o tema e mantém os controles nativos por cima.
                let base = NSBox()
                base.boxType = .custom
                base.titlePosition = .noTitle
                base.borderWidth = 0
                base.contentViewMargins = .zero
                material.contentView = base
                material.autoresizingMask = [.width, .height]
                faixa.addSubview(material)
                vidro = material
            } else {
                vidro = nil
            }
        #else
            vidro = nil
        #endif
        super.init()
        item.target = self
        atualizar()
        observacao = fonte.observar { [weak self] in self?.atualizar() }
    }

    var permiteVidro: Bool { motivo == nil }

    func acompanhar(pagina: NSView, fundo: NSVisualEffectView) {
        self.pagina = pagina
        self.fundo = fundo
        atualizar()
    }

    func seguir(_ tema: TemaDaJanela) {
        janela?.appearance = tema.aparencia
        atualizar()
    }

    func seguirPreferencias(tema: TemaDaJanela, transparencia: Bool, reduzirMovimento: Bool) {
        preferencias.set(transparencia, forKey: Self.chave)
        movimentoDaConta = reduzirMovimento
        seguir(tema)
    }

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool { motivo == nil }

    @objc private func alternar(_ remetente: Any?) {
        guard motivo == nil else { return }
        if let aoPedirTransparencia {
            aoPedirTransparencia(!ligada)
        } else {
            preferencias.set(!ligada, forKey: Self.chave)
            atualizar()
        }
    }

    private var ligada: Bool { preferencias.object(forKey: Self.chave) as? Bool ?? true }

    private func atualizar() {
        let permitiaVidro = permiteVidro
        let acesso = fonte.ler()
        if vidro == nil {
            motivo = "indisponível nesta versão do macOS"
        } else if acesso.reduzirTransparencia {
            motivo = "Reduzir transparência está ligado"
        } else if acesso.aumentarContraste {
            motivo = "Aumentar contraste está ligado"
        } else {
            motivo = nil
        }

        if permitiaVidro != permiteVidro { aoMudarDisponibilidade?(permiteVidro) }
        let aplicarVidro = permiteVidro && ligada
        item.title = motivo.map { "Transparência da barra do título (\($0))" } ?? "Transparência da barra do título"
        item.toolTip = motivo ?? "Alterna a transparência de toda a janela."
        item.isEnabled = motivo == nil
        item.state = aplicarVidro ? .on : .off

        let solido = NSColor(name: nil) { aparencia in
            let escuro = aparencia.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            return escuro
                ? NSColor(srgbRed: 21 / 255, green: 22 / 255, blue: 24 / 255, alpha: 1)
                : NSColor(srgbRed: 245 / 255, green: 246 / 255, blue: 246 / 255, alpha: 1)
        }
        janela?.animationBehavior = (acesso.reduzirMovimento || movimentoDaConta) ? .none : .default
        janela?.isOpaque = !aplicarVidro
        janela?.backgroundColor = aplicarVidro ? .clear : solido
        vidro?.isHidden = !aplicarVidro
        fundo?.isHidden = !aplicarVidro
        // O WebKit compõe a página inteira. A tinta do texto acompanha esta
        // mistura apenas no pacote local, sem reduzir a opacidade da janela.
        pagina?.alphaValue = aplicarVidro ? 0.82 : 1
        #if compiler(>=6.2)
            if #available(macOS 26, *), let vidro = vidro as? NSGlassEffectView {
                vidro.tintColor = solido.withAlphaComponent(0.85)
                (vidro.contentView as? NSBox)?.fillColor = solido.withAlphaComponent(0.9)
            }
        #endif
    }
}
