import Acesso
import AppKit
import Atualizacao
import DadosLocais
import ShellKit
import ResumoWidget
import WebKit

/// O app: uma janela com o pacote, os menus e de onde vêm os dados.
@MainActor
public final class Aplicativo: NSObject, NSApplicationDelegate {
    private static let chaveDeZoom = "Zoom"

    private let pacoteDoApp = Bundle.main
    private var casca: Casca?
    private var janela: NSWindow?
    private var encerrando = false
    private var notificacoes: NotificacoesDoSistema?
    private var statusDaBarra: StatusDaBarra?
    private var janelaDeCaptura: JanelaDeCaptura?
    private var atalhoDeCaptura: AtalhoDeCaptura?
    private var tarefaDoWidget: PedidoDeAberturaDoWidget?
    #if ENSAIO
        private var ensaio: Ensaio?
    #endif

    /// O nome que a pessoa vê vem de `produto.json`, gravado no `Info.plist` na compilação.
    private var nome: String { texto("CFBundleName") ?? "App" }

    public static func rodar() {
        let app = NSApplication.shared
        let delegado = Aplicativo()
        app.delegate = delegado
        app.setActivationPolicy(.regular)
        // `NSApplication.delegate` é fraco.
        withExtendedLifetime(delegado) { app.run() }
    }

    public func applicationDidFinishLaunching(_ notificacao: Notification) {
        // Só a compilação de teste aceita apagar os dados por linha de comando: o comando de
        // remover usa, porque o macOS não deixa outro programa abrir o contêiner do app.
        if CommandLine.arguments.contains("--apagar-dados"), arquivoDeEnsaio != nil {
            Task { await apagarDados() }
            return
        }
        // Do mesmo modo, diz de qual pasta são os dados e desde quando ela existe.
        if CommandLine.arguments.contains("--mostrar-dados"), arquivoDeEnsaio != nil {
            let pasta = pastaDeDados()
            let atributos = try? FileManager.default.attributesOfItem(atPath: pasta.path)
            let criada = atributos?[.creationDate] as? Date
            print("\(pasta.path)\n\(criada?.timeIntervalSince1970 ?? 0)")
            exit(0)
        }
        NSWindow.allowsAutomaticWindowTabbing = false
        guard let recursos = pacoteDoApp.resourceURL else { return NSApp.terminate(nil) }
        _ = try? FileManager.default.createDirectory(at: pastaDeDados(), withIntermediateDirectories: true)

        // Antes de qualquer coisa tocar nos dados: uma versão anterior não mexe nos de uma nova.
        guard FormatoDosDados.abrir(pastaDeDados()) else {
            AvisoDeVersao.dadosDeVersaoMaisNova()
            return NSApp.terminate(nil)
        }

        var abrirExterno: @MainActor @Sendable (URL) -> Void = { NSWorkspace.shared.open($0) }
        #if ENSAIO
            let ensaio = Ensaio()
            self.ensaio = ensaio
            // No ensaio nada é aberto fora: o endereço é só anotado.
            abrirExterno = { ensaio.anotar($0) }
        #endif

        let ligacao = ligar(abrirExterno: abrirExterno)
        // Tudo o que é de conta fica separado por serviço: trocar o app de um para outro não leva
        // cópia, fila nem saída pendente.
        let doServico = DadosDoServico(raiz: pastaDeDados(), origem: ligacao.origem)
        let copia = (ligacao.servico as? ClienteDaAPI).map {
            let identificador = pacoteDoApp.bundleIdentifier ?? Identidade.identificador
            return CopiaNoMac(cliente: $0, pasta: doServico.pasta.appendingPathComponent("copias", isDirectory: true),
                              chaveiro: Chaveiro(servico: doServico.servicoDasChaves(para: identificador)))
        }
        let servico = copia.map { $0 as any Servico } ?? ligacao.servico
        let casca = Casca(
            pacote: Pacote(raiz: recursos.appendingPathComponent("pacote")),
            servico: servico, entrada: ligacao.entrada, aceite: ligacao.aceite,
            copia: copia, servicoLocal: ligacao.local, abrirExterno: abrirExterno)
        if let cliente = ligacao.servico as? ClienteDaAPI,
            let origem = texto("OrigemDoArmazenamento"), let bucket = texto("BucketDoArmazenamento")
        {
            casca.drive = DriveNoMac(cliente: cliente, origem: origem, bucket: bucket,
                raiz: doServico.pasta.appendingPathComponent("transferencias", isDirectory: true))
        }
        casca.marcaDaSaida = SaidaEmAndamento(pasta: doServico.pasta)
        casca.atualizacao = atualizacao()
        // O ensaio não toca na central de notificações: o relatório dele não pede permissão a ninguém.
        #if !ENSAIO
            let notificacoes = NotificacoesDoSistema()
            let alertas = AlertasNoMac(central: notificacoes, preferencias: .standard)
            if doServico.trocouDesdeAUltimaAbertura(.standard) { alertas.cancelarTudo() }
            alertas.explicar = { [weak casca] in await ConfirmacaoDeAlertas.explicar(na: casca?.webView.window) }
            notificacoes.aoClicar = { [weak self] tipo, item, conta in
                self?.mostrar()
                guard let casca = self?.casca else { return }
                Task { await casca.abrirAlerta(tipo: tipo, item: item, conta: conta) }
            }
            casca.alertas = alertas
            self.notificacoes = notificacoes
        #endif
        casca.webView.pageZoom = zoomSalvo
        self.casca = casca
        casca.widget = WidgetNoMac(grupo: pacoteDoApp.object(forInfoDictionaryKey: "GrupoDoWidget") as? String)
        casca.abrirAjustesDoWidget = { [weak self] in self?.ajustesDoWidget(nil) }
        let status = StatusDaBarra(servicoLocal: ligacao.local) { [weak self] in self?.voltarParaAFrente() }
        casca.aoMudarResumoDaBarra = { [weak self, weak status] resumo in
            status?.atualizar(resumo)
            if resumo != nil { self?.abrirTarefaDoWidgetSePermitida() }
        }
        self.statusDaBarra = status
        let captura = JanelaDeCaptura(casca: casca)
        self.janelaDeCaptura = captura
        casca.aoBloquearCaptura = { [weak self, weak captura] in
            captura?.bloquear()
            self?.invalidarPedidoDoWidget()
        }
        casca.abrirEntradaDaCaptura = { [weak self] in self?.voltarParaAFrente() }
        let atalho = AtalhoDeCaptura { [weak captura] in captura?.abrir() }
        self.atalhoDeCaptura = atalho
        casca.abrirAjustesDaCaptura = { [weak atalho] in atalho?.ajustes() }
        let janela = JanelaPrincipal.montar(nome: nome, conteudo: casca.webView, autosave: "principal")
        let transparencia = janela.instalarAparencia(para: casca.webView)
        casca.aoMudarComandos = { comandos in MenuPrincipal.atualizarComandos(comandos) }
        NSApp.mainMenu = MenuPrincipal.montar(
            nome: nome, comVitrine: arquivoDeEnsaio != nil, transparencia: transparencia,
            canalDeTeste: casca.atualizacao?.canalDeTeste, temWidget: casca.widget != nil)
        self.janela = janela
        if casca.temSaidaPorTerminar {
            Task {
                guard await casca.retomarSaida() else { return }
                casca.abrir()
                await casca.conferirVersao()
            }
        } else {
            casca.abrir()
            Task { await casca.conferirVersao() }
        }
        if atalho.ocupado { atalho.ajustes() }
        #if ENSAIO
            janela.orderFront(nil)
            ensaio.comecar(casca: casca, janela: janela, pastaDeDados: pastaDeDados())
        #else
            janela.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        #endif
    }

    public func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { janela?.makeKeyAndOrderFront(nil) }
        return true
    }

    public func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            guard url.scheme == Identidade.esquemaDeLinks, url.query == nil, url.fragment == nil else { continue }
            if url.host == "entrar", url.path.isEmpty { voltarParaAFrente(); continue }
            guard let id = EnderecoDeTarefaDoWidget.ler(url, esquema: Identidade.esquemaDeLinks) else { continue }
            let widget = casca?.widget ?? WidgetNoMac(grupo: pacoteDoApp.object(forInfoDictionaryKey: "GrupoDoWidget") as? String)
            guard let titular = widget?.titularParaAbrir(id) else { continue }
            tarefaDoWidget = PedidoDeAberturaDoWidget(tarefa: id, titular: titular, aguardaPrimeiraConta: casca?.conta == nil)
            voltarParaAFrente()
            abrirTarefaDoWidgetSePermitida()
        }
    }

    private func invalidarPedidoDoWidget() {
        guard var pedido = tarefaDoWidget else { return }
        tarefaDoWidget = pedido.manterAposBloqueio(conta: casca?.conta) ? pedido : nil
    }

    private func abrirTarefaDoWidgetSePermitida() {
        guard let pedido = tarefaDoWidget, let casca, let titular = casca.conta,
              !casca.resumoBloqueado, !casca.terminandoSaida, let widget = casca.widget,
              casca.resumoDaBarra != nil else { return }
        tarefaDoWidget = nil
        guard titular == pedido.titular, widget.permiteAbrir(pedido.tarefa, titular: titular) else { return }
        casca.irParaTarefaDoWidget(pedido.tarefa, titular: titular)
    }

    public func applicationWillTerminate(_ notificacao: Notification) {
        atalhoDeCaptura?.encerrar()
        casca?.drive?.encerrar()
    }

    public func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    /// ⌘Q, o menu do Dock e o desligamento do Mac: com texto por salvar, a janela pergunta antes.
    public func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if janelaDeCaptura?.permitirEncerramento() == false { return .terminateCancel }
        guard let casca, casca.webView.url != nil else { return .terminateNow }
        if !encerrando {
            encerrando = true
            casca.pedirParaLargar(perguntando: { [weak self] in self?.voltarParaAFrente() }) { [weak self] como in
                self?.encerrando = false
                NSApp.reply(toApplicationShouldTerminate: como != .fica)
                // A resposta vem da página, não de um evento, e o laço do encerramento só a vê no
                // evento seguinte. Sem este, o app fica ali e o próximo pedido de encerrar se perde.
                if let acordar = NSEvent.otherEvent(
                    with: .applicationDefined, location: .zero, modifierFlags: [], timestamp: 0,
                    windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0)
                {
                    NSApp.postEvent(acordar, atStart: false)
                }
            }
        }
        return .terminateLater
    }

    // MARK: - Menus

    /// O "Sobre" diz também o que o app pede do Mac: é o mesmo mínimo que o macOS confere.
    @objc func sobre(_ sender: Any?) {
        let minimo = pacoteDoApp.object(forInfoDictionaryKey: "LSMinimumSystemVersion") as? String ?? ""
        let requisito = "Requer macOS \(minimo) ou mais novo, em Mac com chip Apple."
        NSApp.orderFrontStandardAboutPanel(options: [
            .credits: NSAttributedString(
                string: requisito,
                attributes: [
                    .font: NSFont.systemFont(ofSize: NSFont.smallSystemFontSize),
                    .foregroundColor: NSColor.secondaryLabelColor,
                ])
        ])
    }

    @objc func recarregar(_ sender: Any?) {
        mostrar()
        casca?.recarregar()
    }

    @objc func ajustesDoWidget(_ sender: Any?) {
        guard let widget = casca?.widget else { return }
        let alerta = NSAlert()
        alerta.messageText = "Títulos no widget"
        alerta.informativeText = "Por padrão o widget mostra apenas contagens. Os títulos escolhidos ficam no resumo compartilhado deste Mac."
        alerta.addButton(withTitle: "Só contagens")
        alerta.addButton(withTitle: "Mostrar títulos")
        alerta.addButton(withTitle: "Cancelar")
        let escolha = alerta.runModal()
        guard escolha != .alertThirdButtonReturn else { return }
        do {
            try widget.escolherTitulos(escolha == .alertSecondButtonReturn)
            casca?.webView.evaluateJavaScript("window.dispatchEvent(new Event('casca:barra'))", completionHandler: nil)
        } catch {
            let falha = NSAlert()
            falha.messageText = "Não foi possível alterar o widget"
            falha.informativeText = "Tente novamente."
            falha.runModal()
        }
    }

    @objc func ajustesDaCaptura(_ sender: Any?) { atalhoDeCaptura?.ajustes() }

    @objc func capturar(_ sender: Any?) { janelaDeCaptura?.abrir() }

    @objc func sairDaConta(_ sender: Any?) {
        mostrar()
        casca?.pedirSaida()
    }

    @objc func procurarAtualizacoes(_ sender: Any?) {
        mostrar()
        Task { await casca?.procurarAtualizacao() }
    }

    @objc func alternarCanalDeTeste(_ sender: Any?) {
        guard let atualizacao = casca?.atualizacao else { return }
        atualizacao.canalDeTeste.toggle()
        (sender as? NSMenuItem)?.state = atualizacao.canalDeTeste ? .on : .off
        Task { await casca?.conferirVersao() }
    }

    @objc func abrirPainel(_ sender: Any?) {
        mostrar()
        casca?.irPara()
    }

    /// Quem veio do teclado a página confere: num campo ou numa janela aberta, ela não executa.
    @objc func executarComando(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        let peloTeclado = NSApp.currentEvent?.type == .keyDown
        mostrar()
        casca?.webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('casca:comando',"
                + " { detail: { id: '\(id)', keyboard: \(peloTeclado) } }))",
            completionHandler: nil)
    }

    @objc func abrirVitrine(_ sender: Any?) {
        mostrar()
        casca?.irPara("vitrine.html")
    }

    @objc func tamanhoReal(_ sender: Any?) { ajustarZoom(1) }
    @objc func ampliar(_ sender: Any?) { ajustarZoom((casca?.webView.pageZoom ?? 1) + 0.1) }
    @objc func reduzir(_ sender: Any?) { ajustarZoom((casca?.webView.pageZoom ?? 1) - 0.1) }

    private func mostrar() {
        janela?.makeKeyAndOrderFront(nil)
    }

    private func ajustarZoom(_ valor: CGFloat) {
        let zoom = min(max(valor, 0.5), 2)
        casca?.webView.pageZoom = zoom
        UserDefaults.standard.set(Double(zoom), forKey: Self.chaveDeZoom)
    }

    private var zoomSalvo: CGFloat {
        let salvo = UserDefaults.standard.double(forKey: Self.chaveDeZoom)
        return salvo == 0 ? 1 : min(max(salvo, 0.5), 2)
    }

    // MARK: - Dados e serviço

    /// Só com endereço HTTPS e chave na compilação.
    private func atualizacao() -> AtualizacaoNoMac? {
        guard let configuracao = ConfiguracaoDaAtualizacao(
            endereco: texto("ListaDeVersoes"), chave: texto("ChaveDasVersoes")),
            let atual = Versao(
                texto("CFBundleShortVersionString") ?? "",
                compilacao: Int(texto("CFBundleVersion") ?? "") ?? 0)
        else { return nil }
        return AtualizacaoNoMac(
            configuracao: configuracao, pasta: pastaDeDados(), atual: atual, app: pacoteDoApp.bundleURL,
            preferencias: .standard)
    }

    private func texto(_ chave: String) -> String? {
        pacoteDoApp.localizedInfoDictionary?[chave] as? String
            ?? pacoteDoApp.object(forInfoDictionaryKey: chave) as? String
    }

    private func pastaDeDados() -> URL {
        let identificador = pacoteDoApp.bundleIdentifier ?? Identidade.identificador
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(Identidade.pasta(para: identificador), isDirectory: true)
    }

    /// Só a compilação de teste leva este arquivo.
    private var arquivoDeEnsaio: Data? {
        pacoteDoApp.url(forResource: "ensaio", withExtension: "json").flatMap { try? Data(contentsOf: $0) }
    }

    /// O app de verdade, montado para o serviço deste Mac, leva só o endereço.
    private var arquivoDoServico: Data? {
        pacoteDoApp.url(forResource: "servico", withExtension: "json").flatMap { try? Data(contentsOf: $0) }
    }

    /// Onde ficam o acesso e o número deste Mac. Cada serviço publicado tem os seus.
    private func chaveiro(para origem: URL?) -> Chaveiro {
        let identificador = pacoteDoApp.bundleIdentifier ?? Identidade.identificador
        let doServico = DadosDoServico(raiz: pastaDeDados(), origem: origem)
        return Chaveiro(servico: doServico.servicoDoAcesso(para: identificador))
    }

    private struct Ligacao {
        let servico: any Servico
        let entrada: any PortaDeEntrada
        var aceite: URL?
        /// O endereço do serviço. Nulo sem serviço.
        var origem: URL?
        /// Só no app de verdade ligado a um serviço deste Mac.
        var local = false
    }

    /// Com conta de ensaio, o app entra sozinho. Só com o endereço, a entrada é pelo navegador.
    /// Sem nenhum dos dois não há serviço: o endereço publicado ainda não existe.
    private func ligar(abrirExterno: @escaping @MainActor @Sendable (URL) -> Void) -> Ligacao {
        let versao = pacoteDoApp.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let versoes = VersoesDoApp(
            app: versao,
            contrato: pacoteDoApp.object(forInfoDictionaryKey: "VersaoDoContrato") as? Int ?? 0)
        let semServico = Ligacao(servico: SemServico(), entrada: SemServico())
        let deEnsaio = arquivoDeEnsaio
        guard let arquivo = deEnsaio ?? arquivoDoServico else { return semServico }
        if let deEnsaio, let ensaio = try? JSONDecoder().decode(ConfiguracaoDoServico.self, from: deEnsaio) {
            guard let cliente = ClienteDaAPI(configuracao: ensaio, versoes: versoes) else { return semServico }
            return Ligacao(servico: cliente, entrada: EntradaAutomatica(), origem: ensaio.endereco)
        }
        guard let endereco = try? JSONDecoder().decode([String: URL].self, from: arquivo)["api"] else {
            return semServico
        }
        var aoReceber: @Sendable () async -> Void = {}
        #if ENSAIO
            if let ensaio { aoReceber = { await ensaio.antesDeGravar() } }
        #endif
        let acesso = Acesso(
            origem: endereco,
            aparelho: Aparelho(
                nome: Host.current().localizedName ?? "Mac", versao: versao, contrato: versoes.contrato),
            cofre: chaveiro(para: endereco), abrir: { url in await abrirExterno(url) },
            voltou: { [weak self] in await self?.voltarParaAFrente() }, aoReceber: aoReceber,
            aoRetomarLeitura: { [weak self] in await self?.revalidarLeituras() })
        guard let cliente = ClienteDaAPI(origem: endereco, portador: acesso, versoes: versoes) else {
            return semServico
        }
        return Ligacao(
            servico: cliente, entrada: acesso, aceite: endereco.appendingPathComponent("aceite"), origem: endereco,
            local: deEnsaio == nil && ["localhost", "127.0.0.1"].contains(endereco.host))
    }

    /// Depois do navegador, a janela volta. No ensaio ela não toma a tela de quem usa o Mac.
    private func voltarParaAFrente() {
        #if !ENSAIO
            mostrar()
            NSApp.activate(ignoringOtherApps: true)
        #endif
    }

    private func revalidarLeituras() {
        casca?.webView.evaluateJavaScript("window.dispatchEvent(new Event('focus'))", completionHandler: nil)
    }

    private func apagarDados() async {
        let dados = WKWebsiteDataStore.default()
        await dados.removeData(
            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        if let identificador = pacoteDoApp.bundleIdentifier {
            UserDefaults.standard.removePersistentDomain(forName: identificador)
        }
        // Só o app de teste chega aqui, e ele usa o serviço deste Mac.
        for item in Acesso.itensDoCofre { try? chaveiro(para: nil).apagar(item) }
        if let identificador = pacoteDoApp.bundleIdentifier {
            let chavesDosDados = Chaveiro(servico: identificador + ".dados")
            for item in (try? chavesDosDados.nomes()) ?? [] { try? chavesDosDados.apagar(item) }
        }
        try? FileManager.default.removeItem(at: pastaDeDados())
        print("dados apagados")
        exit(0)
    }
}

/// A conta de ensaio entra sozinha: não há o que pedir.
private struct EntradaAutomatica: PortaDeEntrada {
    func conta() async -> String? { nil }
    func situacao() async -> SituacaoDoAcesso { SituacaoDoAcesso(.automatico) }
    func entrar() async -> SituacaoDoAcesso { SituacaoDoAcesso(.automatico) }
    func cancelar() async -> SituacaoDoAcesso { SituacaoDoAcesso(.automatico) }
    func contaGuardada() async -> String? { nil }
    func encerrarNoServico() async -> Bool { true }
    func sair() async {}
}

/// Sem endereço do serviço não há dados nem entrada.
private struct SemServico: Servico, PortaDeEntrada {
    private let falha = ResultadoDoServico.falha(
        codigo: "sem_sessao", mensagem: "A entrada no Mac ainda não está disponível.")

    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico {
        RespostaDoServico(falha)
    }
    func conta(tela: Int) async -> RespostaDoServico { RespostaDoServico(falha) }
    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico { RespostaDoServico(falha) }

    func conta() async -> String? { nil }
    func situacao() async -> SituacaoDoAcesso { SituacaoDoAcesso(.indisponivel) }
    func entrar() async -> SituacaoDoAcesso { SituacaoDoAcesso(.indisponivel) }
    func cancelar() async -> SituacaoDoAcesso { SituacaoDoAcesso(.indisponivel) }
    func contaGuardada() async -> String? { nil }
    func encerrarNoServico() async -> Bool { true }
    func sair() async {}
}
