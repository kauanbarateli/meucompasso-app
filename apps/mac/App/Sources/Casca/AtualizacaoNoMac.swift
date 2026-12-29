import AppKit
import Atualizacao

/// Procura, confere e entrega a versão nova. Quem instala é a pessoa, com o pacote aberto: o app
/// isolado pelo macOS não troca o próprio arquivo.
@MainActor
final class AtualizacaoNoMac {
    enum Busca: Equatable { case nova(String), emDia, falhou }

    private static let chaveDoCanal = "canalDeTeste"
    private static let chaveDaSerie = "serieDaListaDeVersoes"
    private static let semDownload =
        "Não foi possível baixar a versão nova. Confira a internet e tente de novo."

    private let configuracao: ConfiguracaoDaAtualizacao
    private let buscador: BuscadorDeVersoes
    private let troca: TrocaDeVersao
    private let atual: Versao
    private let app: URL
    private let sistema: OperatingSystemVersion
    private let preferencias: UserDefaults
    /// Por que não se pode trocar agora. Nulo: pode.
    var impedimento: @MainActor () async -> String? = { "O app ainda está abrindo." }
    var abrirPacote: @MainActor (URL) -> Bool = { NSWorkspace.shared.open($0) }
    /// Depois da resposta à página: encerrar ainda pergunta pelo texto por salvar.
    var encerrar: @MainActor () -> Void = { Task { @MainActor in NSApp.terminate(nil) } }

    private var oferta: PacoteDaVersao?
    private var emCurso = false
    private(set) var procurou = false
    /// A pessoa escolheu "Depois": o aviso some até ela procurar ou o app abrir de novo.
    var adiada = false

    init(
        configuracao: ConfiguracaoDaAtualizacao, pasta: URL, atual: Versao, app: URL,
        preferencias: UserDefaults, buscador: BuscadorDeVersoes = BuscadorDeVersoes(),
        sistema: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion
    ) {
        (self.configuracao, self.buscador, self.sistema) = (configuracao, buscador, sistema)
        (self.atual, self.app, self.preferencias) = (atual, app, preferencias)
        troca = TrocaDeVersao(pasta: pasta)
    }

    /// Desligado até a pessoa ligar no menu.
    var canalDeTeste: Bool {
        get { preferencias.bool(forKey: Self.chaveDoCanal) }
        set {
            preferencias.set(newValue, forKey: Self.chaveDoCanal)
            (oferta, procurou, adiada) = (nil, false, false)
        }
    }

    var disponivel: String? { oferta?.versao }

    @discardableResult
    func procurar() async -> Busca {
        procurou = true
        do {
            let lista = try await buscador.lista(configuracao)
            guard lista.serie >= preferencias.integer(forKey: Self.chaveDaSerie) else {
                throw FalhaDaAtualizacao.listaAntiga
            }
            preferencias.set(lista.serie, forKey: Self.chaveDaSerie)
            oferta = lista.oferta(para: atual, canalDeTeste: canalDeTeste, sistema: sistema)
            return oferta.map { .nova($0.versao) } ?? .emDia
        } catch {
            return .falhou
        }
    }

    /// Nulo quando o pacote foi aberto e o app vai encerrar; senão, a frase para a pessoa.
    func atualizar() async -> String? {
        guard !emCurso else { return "A atualização já está em andamento." }
        emCurso = true
        defer { emCurso = false }
        if let motivo = await impedimento() { return motivo }
        // Lê a lista de novo: a versão anunciada pode ter sido retirada.
        guard await procurar() != .falhou else { return Self.semDownload }
        guard let oferta, let nova = oferta.numero else { return "Não há versão nova." }
        let arquivo = troca.lugarDoPacote(oferta)
        do {
            try await buscador.pacote(oferta, de: configuracao, para: arquivo)
        } catch FalhaDaAtualizacao.semServidor {
            return Self.semDownload
        } catch {
            return "O pacote baixado não passou na conferência. Nada foi trocado."
        }
        // O download demora: um envio ou uma saída pode ter começado.
        if let motivo = await impedimento() { return motivo }
        do {
            try troca.guardarAnterior(app, de: atual, para: nova)
        } catch {
            return "Não foi possível guardar a versão atual. Nada foi trocado."
        }
        guard abrirPacote(arquivo) else { return "Não foi possível abrir o pacote. Nada foi trocado." }
        encerrar()
        return nil
    }

    /// Chamado depois de os dados locais serem lidos: a versão nova apaga a anterior.
    func concluirTroca() { troca.concluir(atual) }

    var versaoAnterior: URL? { troca.anterior }
}

/// Os avisos do Mac sobre versões: o que a página não mostra.
@MainActor
enum AvisoDeVersao {
    private static func mostrar(_ titulo: String, _ texto: String, botoes: [String], na janela: NSWindow?) async
        -> Bool
    {
        let alerta = NSAlert()
        alerta.messageText = titulo
        alerta.informativeText = texto
        botoes.forEach { alerta.addButton(withTitle: $0) }
        guard let janela, janela.isVisible else { return alerta.runModal() == .alertFirstButtonReturn }
        return await alerta.beginSheetModal(for: janela) == .alertFirstButtonReturn
    }

    static func semNovidade(_ busca: AtualizacaoNoMac.Busca, na janela: NSWindow?) async {
        var (titulo, texto) = ("Não há atualização", "Você já usa a versão mais recente.")
        if busca == .falhou {
            (titulo, texto) = ("Não foi possível procurar", "Confira a internet e tente de novo.")
        }
        _ = await mostrar(titulo, texto, botoes: ["Entendi"], na: janela)
    }

    /// A versão nova abriu e não leu os dados: a anterior continua guardada.
    static func dadosNaoLidos(anterior: URL, na janela: NSWindow?) async {
        let mostra = await mostrar(
            "Os dados deste Mac não abriram",
            "Nada foi apagado. A versão anterior do app está guardada: abra a pasta e volte a ela.",
            botoes: ["Mostrar no Finder", "Agora não"], na: janela)
        if mostra { NSWorkspace.shared.activateFileViewerSelecting([anterior]) }
    }

    static func dadosDeVersaoMaisNova() {
        let alerta = NSAlert()
        alerta.messageText = "Estes dados são de uma versão mais nova"
        alerta.informativeText =
            "Abra a versão mais nova do app. Esta não lê o que ela gravou, e nada foi apagado."
        alerta.addButton(withTitle: "Encerrar")
        alerta.runModal()
    }
}
