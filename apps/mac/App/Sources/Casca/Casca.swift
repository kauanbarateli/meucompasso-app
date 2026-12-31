import AppKit
import DadosLocais
import os
import ShellKit
import WebKit

/// A janela web do app: serve o pacote pelo esquema próprio, ouve a ponte e decide para onde
/// cada navegação vai. Quem monta entrega de onde vêm os dados, a entrada e como abrir o que é
/// de fora.
@MainActor
public final class Casca: NSObject {
    /// Troca quando a conta muda: quem precisa da janela web a pede aqui a cada vez.
    public private(set) var webView: WKWebView
    var drive: DriveNoMac?
    /// Capas e fotos já vistas, para quando a internet cai.
    let imagensVistas = ImagensVistas()
    /// Escolher arquivo, imprimir e guardar (`PaineisDoSistema.swift`).
    let paineis = PaineisDoSistema()
    /// Trocado no teste; sem isso, quem conta é o Drive.
    var enviosDoDrive: (@MainActor () -> Int)?
    private let pacote: Pacote
    let dados: WKWebsiteDataStore
    /// A conta da última página que a perguntou.
    var conta: String? {
        didSet { if oldValue != conta { bloquearResumoDaBarra() } }
    }
    var resumoDaBarra: ResumoDaBarra?
    var resumoBloqueado = true
    /// A leitura da cópia voltou recusada porque a chave não abriu.
    var chaveDaCopiaPresa = false
    var geracaoDoResumo = 0
    var widget: WidgetNoMac?
    var aoMudarResumoDaBarra: (@MainActor (ResumoDaBarra?) -> Void)?
    var aoBloquearCaptura: (@MainActor () -> Void)?
    var abrirEntradaDaCaptura: (@MainActor () -> Void)?
    var abrirAjustesDaCaptura: (@MainActor () -> Void)?
    var aoMudarComandos: (@MainActor ([ComandoDoMenu]) -> Void)?
    var abrirAjustesDoWidget: (@MainActor () -> Void)?
    func bloquearResumoDaBarra() {
        imagensVistas.limpar()
        do { try widget?.limpar() } catch { registro.error("resumo compartilhado não pôde ser apagado") }
        aoBloquearCaptura?()
        geracaoDoResumo += 1
        resumoBloqueado = true
        chaveDaCopiaPresa = false
        resumoDaBarra = nil
        aoMudarResumoDaBarra?(nil)
        // Trocada a conta, o menu não guarda o que a anterior oferecia.
        aoMudarComandos?([])
    }
    @discardableResult
    func receberResumoDaBarra(_ resumo: ResumoDaBarra) -> Bool {
        guard !terminandoSaida, !resumoBloqueado, conta == resumo.titular else { return false }
        let proximo = resumo.proximo.map {
            ResumoDaBarra.Proximo(inicio: $0.inicio, titulo: alertas?.mostrarTitulo == true ? $0.titulo : nil, copiado: $0.copiado)
        }
        let autorizado = ResumoDaBarra(titular: resumo.titular, abertas: resumo.abertas,
                                      concluidas: resumo.concluidas, proximo: proximo, semInternet: resumo.semInternet, tarefas: resumo.tarefas, tituloProprio: resumo.tituloProprio, proximoDaCopia: resumo.proximoDaCopia)
        resumoDaBarra = autorizado
        if let limite = copia?.vencimentoDoContato(de: resumo.titular), limite > Date(),
           let hora = copia?.horaDaCopia(de: resumo.titular) {
            do { try widget?.publicar(autorizado, ate: limite, atualizado: hora) }
            catch { registro.error("resumo compartilhado não pôde ser guardado") }
        } else {
            do { try widget?.limpar() } catch { registro.error("resumo compartilhado não pôde ser apagado") }
        }
        aoMudarResumoDaBarra?(autorizado)
        return true
    }
    let servico: any Servico
    let copia: (any CopiaNaCasca)?
    let entrada: any PortaDeEntrada
    /// Onde fica anotada a saída começada. Sem ela, uma queda no meio não é retomada.
    var marcaDaSaida: SaidaEmAndamento?
    /// Enquanto uma saída está em andamento, nenhuma página é carregada nem muda nada.
    var terminandoSaida = false {
        didSet { if terminandoSaida { bloquearResumoDaBarra() } }
    }
    /// A limpeza falhou: verdadeiro tenta de novo, falso encerra o app.
    var avisarSaidaIncompleta: @MainActor (NSWindow?) async -> Bool = ConfirmacaoDaCopia.saidaIncompleta
    /// "Sair da conta…" não pôde acontecer, e a pessoa precisa saber por quê.
    var avisarSemSaida: @MainActor (SemSaida, NSWindow?) async -> Void = ConfirmacaoDaCopia.semSaida
    /// Saiu, e o serviço não confirmou o encerramento deste aparelho.
    var avisarAparelhoNaLista: @MainActor (NSWindow?) async -> Void = ConfirmacaoDaCopia.aparelhoNaLista
    var encerrarOApp: @MainActor () -> Void = { NSApp.terminate(nil) }
    /// Nulo sem endereço ou chave na compilação: o app não procura versão.
    var atualizacao: AtualizacaoNoMac? {
        didSet {
            atualizacao?.impedimento = { [weak self] in
                // Sem a janela não há como conferir: nada é trocado.
                guard let self else { return "O app está fechando." }
                return await self.impedimentoParaTrocar()
            }
        }
    }
    /// Nulo no app de ensaio: ele não toca na central de notificações do macOS.
    var alertas: AlertasNoMac?
    var rodadaDeAlertas: Task<Void, Never>?
    var pedidoDeAlertas: Bool?
    /// A última relação lida, para replanejar sem rede antes de a cópia existir.
    var previstosLidos: (titular: String, dados: Data)?
    /// Envios da fila que o serviço ainda não respondeu.
    var enviando = 0
    var avisarSemNovidade: @MainActor (AtualizacaoNoMac.Busca, NSWindow?) async -> Void = AvisoDeVersao.semNovidade
    var avisarDadosNaoLidos: @MainActor (URL, NSWindow?) async -> Void = AvisoDeVersao.dadosNaoLidos
    /// Quem confirma a saída quando a página não mostra a tela dela.
    var confirmarSaida: @MainActor (Int?, NSWindow?) async -> Bool = ConfirmacaoDaCopia.sair
    /// A tela de aceite do serviço. Nulo sem serviço.
    private let aceite: URL?
    /// O serviço roda neste Mac: sem resposta dele, o que se diz é que ele está parado.
    private let servicoLocal: Bool
    private let abrirExterno: @MainActor (URL) -> Void
    /// Só a classe e a contagem: o conteúdo nunca vai para o registro.
    private var recusas = 0
    /// O pedido para largar a página ainda sem resposta.
    private var espera: (numero: Int, responder: @MainActor (Largada) -> Void)?
    private var pedidos = 0
    var diarioDeEnsaio: [String] = []
    static func modoDoLaco() -> String { RunLoop.current.currentMode?.rawValue ?? "-" }
    /// Quantos documentos já foram carregados na janela.
    private(set) var tela = 0
    private let registro = Logger(subsystem: Identidade.identificador, category: "ponte")
    /// Mantém a janela coberta até o conteúdo descartar o acesso privado ao voltar.
    private var protecoes = Set<String>()
    /// A troca no teste usa uma área sintética, sem tocar na área geral.
    var copiarNaArea: @MainActor (String) -> Bool = { Casca.copiarPrivado($0) }

    public init(
        pacote: Pacote, servico: any Servico, entrada: any PortaDeEntrada, aceite: URL? = nil,
        dados: WKWebsiteDataStore = .default(), copia: (any CopiaNaCasca)? = nil,
        servicoLocal: Bool = false, abrirExterno: @escaping @MainActor (URL) -> Void
    ) {
        (self.pacote, self.dados, self.servicoLocal) = (pacote, dados, servicoLocal)
        webView = Self.janelaWeb(pacote, dados, servicoLocal: servicoLocal)
        self.servico = servico
        self.entrada = entrada
        self.copia = copia
        self.aceite = aceite
        self.abrirExterno = abrirExterno
        super.init()
        ligar()
        observarProtecaoDoSistema()
    }

    private static let chaveDaJanelaPassiva = "sincronizacao.janelaPassivaMs"

    /// Preferência da instalação, não da conta; só o deslocamento limitado chega à página.
    static func deslocamentoDaJanela(
        preferencias: UserDefaults = .standard, gerar: () -> Int = { Int.random(in: 0...180_000) }
    ) -> Int {
        if let salvo = preferencias.object(forKey: chaveDaJanelaPassiva) as? Int,
           (0...180_000).contains(salvo) { return salvo }
        let novo = gerar()
        precondition((0...180_000).contains(novo))
        preferencias.set(novo, forKey: chaveDaJanelaPassiva)
        return novo
    }

    private static func janelaWeb(
        _ pacote: Pacote, _ dados: WKWebsiteDataStore, servicoLocal: Bool
    ) -> WKWebView {
        let configuracao = WKWebViewConfiguration()
        configuracao.websiteDataStore = dados
        let deslocamento = deslocamentoDaJanela()
        let script = "Object.defineProperty(globalThis, '__janelaPassivaDoMac', {value: \(deslocamento), writable: false, configurable: false});"
        configuracao.userContentController.addUserScript(
            WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if servicoLocal {
            let local = "Object.defineProperty(globalThis, '__servicoDesteMac', {value: true, writable: false, configurable: false});"
            configuracao.userContentController.addUserScript(
                WKUserScript(source: local, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // O sinal de que este app entrega a capa real pela rota local (ADR 0147).
        let capas = "Object.defineProperty(globalThis, '__capaRealNoMac', {value: true, writable: false, configurable: false});"
        configuracao.userContentController.addUserScript(
            WKUserScript(source: capas, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuracao.setURLSchemeHandler(ServidorDoPacote(pacote: pacote), forURLScheme: Identidade.esquemaDoPacote)
        configuracao.preferences.javaScriptCanOpenWindowsAutomatically = false
        return WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: configuracao)
    }

    private func ligar() {
        webView.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "ponte")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        let doPacote = webView.configuration.urlSchemeHandler(forURLScheme: Identidade.esquemaDoPacote)
        (doPacote as? ServidorDoPacote)?.casca = self
        paineis.ligar(webView, a: self)
    }

    /// Não conserva o texto na tarefa: só apaga se ninguém voltou a copiar.
    @discardableResult
    static func copiarPrivado(_ texto: String, area: NSPasteboard = .general, prazo: Duration = .seconds(30)) -> Bool {
        area.clearContents()
        guard area.setString(texto, forType: .string) else { return false }
        let versao = area.changeCount
        Task { @MainActor in
            try? await Task.sleep(for: prazo)
            if area.changeCount == versao { area.clearContents() }
        }
        return true
    }

    /// A capa pedida pela página vale para o documento atual, como os pedidos da ponte.
    fileprivate func capa(_ numero: Int) async -> CapaDoServico {
        guard !terminandoSaida else { return .semImagem(status: 401) }
        return await servico.capa(numero, tela: tela)
    }

    private func observarProtecaoDoSistema() {
        let workspace = NSWorkspace.shared.notificationCenter
        workspace.addObserver(self, selector: #selector(dormir), name: NSWorkspace.willSleepNotification, object: nil)
        workspace.addObserver(self, selector: #selector(acordar), name: NSWorkspace.didWakeNotification, object: nil)
        workspace.addObserver(self, selector: #selector(suspenderSessao), name: NSWorkspace.sessionDidResignActiveNotification, object: nil)
        workspace.addObserver(self, selector: #selector(retomarSessao), name: NSWorkspace.sessionDidBecomeActiveNotification, object: nil)
        let tela = DistributedNotificationCenter.default()
        tela.addObserver(self, selector: #selector(bloquearTela), name: Notification.Name("com.apple.screenIsLocked"), object: nil, suspensionBehavior: .deliverImmediately)
        tela.addObserver(self, selector: #selector(desbloquearTela), name: Notification.Name("com.apple.screenIsUnlocked"), object: nil, suspensionBehavior: .deliverImmediately)
    }

    @objc private func dormir(_ aviso: Notification) { cobrir("repouso") }
    @objc private func acordar(_ aviso: Notification) {
        // O repouso do motor pode estar em horas: quem acorda o Mac vê o que mudou já.
        webView.evaluateJavaScript("window.dispatchEvent(new Event('casca:acordou'))", completionHandler: nil)
        revelarDepoisDeProteger("repouso")
    }
    @objc private func suspenderSessao(_ aviso: Notification) { cobrir("sessao") }
    @objc private func retomarSessao(_ aviso: Notification) { revelarDepoisDeProteger("sessao") }
    @objc private func bloquearTela(_ aviso: Notification) { cobrir("tela") }
    @objc private func desbloquearTela(_ aviso: Notification) { revelarDepoisDeProteger("tela") }

    private func cobrir(_ motivo: String) {
        protecoes.insert(motivo)
        webView.isHidden = true
        webView.evaluateJavaScript("window.dispatchEvent(new Event('casca:proteger'))", completionHandler: nil)
    }

    private func revelarDepoisDeProteger(_ motivo: String) {
        protecoes.remove(motivo)
        guard protecoes.isEmpty else { return }
        let pagina = webView
        pagina.callAsyncJavaScript(
            "window.dispatchEvent(new Event('casca:proteger')); return true;",
            arguments: [:], in: nil, in: .page
        ) { [weak self] resposta in
            guard let self, self.webView === pagina, self.protecoes.isEmpty else { return }
            if case .failure = resposta {
                // Página que não responde não pode voltar exibindo o conteúdo anterior.
                self.descartarAPagina()
                self.webView.isHidden = false
            } else {
                pagina.isHidden = false
            }
        }
    }

    /// A conta mudou: a página e o histórico dela saem junto com a janela web que os guardava.
    /// Esconder não bastaria, porque o que sobrasse poderia ser gravado na conta nova.
    func descartarAPagina(indoPara destino: URL? = nil) {
        // O que a página antiga ainda ia decidir não chega mais.
        encerrarEspera(.fica)
        drive?.invalidar()
        let antiga = webView
        antiga.configuration.userContentController.removeAllScriptMessageHandlers()
        (antiga.navigationDelegate, antiga.uiDelegate) = (nil, nil)
        webView = Self.janelaWeb(pacote, dados, servicoLocal: servicoLocal)
        ligar()
        webView.isHidden = !protecoes.isEmpty
        webView.pageZoom = antiga.pageZoom
        webView.frame = antiga.frame
        if let janela = antiga.window as? JanelaPrincipal {
            janela.substituir(antiga, por: webView)
        } else if let janela = antiga.window, janela.contentView === antiga {
            janela.contentView = webView
            janela.makeFirstResponder(webView)
        }
        if let destino { webView.load(URLRequest(url: destino)) } else { abrir() }
    }

    /// Quanto uma página tem para dizer se segura um pedido de ser largada.
    static let prazoDaPagina: TimeInterval = 2

    /// O que a página fez de um pedido para ser largada.
    public enum Largada: Sendable {
        /// Não havia texto por salvar, ou a pessoa escolheu descartar.
        case livre
        /// A pessoa continuou editando.
        case fica
        /// Sem resposta no prazo.
        case travada
    }

    /// ⌘R, Ir > Painel e Encerrar largam a página. Com texto por salvar, ela segura o pedido,
    /// pergunta e diz o que foi escolhido. São também a saída de uma tela travada: sem resposta no
    /// prazo, seguem assim mesmo. Todo pedido é respondido, também o que outro atropela.
    public func pedirParaLargar(
        perguntando: @escaping @MainActor () -> Void = {},
        _ responder: @escaping @MainActor (Largada) -> Void
    ) {
        encerrarEspera(.fica)
        guard webView.url != nil else { return responder(.livre) }
        pedidos += 1
        let (numero, pedida) = (pedidos, webView)
        diarioDeEnsaio.append("largar \(numero)")
        espera = (numero, responder)
        let prazo = Timer(timeInterval: Self.prazoDaPagina, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.encerrarEspera(.travada, de: numero) }
        }
        // Nos modos comuns: enquanto encerra, o app espera num laço de painel.
        RunLoop.main.add(prazo, forMode: .common)
        // O WebKit pode mostrar a pergunta e receber o clique antes de devolver o controle
        // ao Mac. Ouvir antes de pedir preserva a resposta mesmo nesse intervalo.
        pedida.callAsyncJavaScript(
            """
            window.__escolhaAoLargar?.cancelar();
            const pedido = { numero };
            pedido.resposta = new Promise(resolve => {
                const decidir = evento => {
                    window.removeEventListener('casca:decidido', decidir);
                    resolve(evento?.detail === true);
                };
                pedido.cancelar = decidir;
                window.addEventListener('casca:decidido', decidir);
            });
            const segue = window.dispatchEvent(new Event('casca:largar', { cancelable: true }));
            if (segue) pedido.cancelar();
            window.__escolhaAoLargar = segue ? undefined : pedido;
            return segue;
            """,
            arguments: ["numero": numero], in: nil, in: .page
        ) { [weak self] resposta in
            self?.diarioDeEnsaio.append("segue \(numero) \(resposta)")
            guard let self, self.espera?.numero == numero else { return }
            prazo.invalidate()
            // Página que caiu não tem pergunta a fazer: ficar deixaria ⌘R e Encerrar sem efeito.
            guard case .success(let valor) = resposta, let segue = valor as? Bool else {
                return self.encerrarEspera(.travada, de: numero)
            }
            if segue { return self.encerrarEspera(.livre, de: numero) }
            // A página respondeu. A pessoa decide sem prazo.
            perguntando()
            pedida.callAsyncJavaScript(
                """
                const pedido = window.__escolhaAoLargar;
                if (pedido?.numero !== numero) return false;
                const escolha = await pedido.resposta;
                if (window.__escolhaAoLargar === pedido) delete window.__escolhaAoLargar;
                return escolha;
                """,
                arguments: ["numero": numero], in: nil, in: .page
            ) { [weak self] escolha in
                let descartou = (try? escolha.get()) as? Bool == true
                self?.encerrarEspera(descartou ? .livre : .fica, de: numero)
            }
        }
    }

    private func encerrarEspera(_ como: Largada, de numero: Int? = nil) {
        guard let pendente = espera, numero == nil || pendente.numero == numero else { return }
        espera = nil
        diarioDeEnsaio.append("responde \(pendente.numero) \(como) modo=\(RunLoop.current.currentMode?.rawValue ?? "-")")
        pendente.responder(como)
    }

    public func recarregar() {
        guard !terminandoSaida else { return }
        guard webView.url != nil else { return abrir() }
        let pedida = webView
        pedirParaLargar { [weak self] como in
            guard let self, self.webView === pedida, !self.terminandoSaida else { return }
            switch como {
            case .livre: pedida.reload()
            // Uma página presa não atende nem a recarga: a janela web é trocada.
            case .travada: self.descartarAPagina(indoPara: pedida.url)
            case .fica: break
            }
        }
    }

    /// O `abrir` pedido pela pessoa num menu.
    public func irPara(_ caminho: String = "") {
        guard !terminandoSaida else { return }
        pedirParaLargar { [weak self] como in
            guard let self, !self.terminandoSaida else { return }
            switch como {
            case .livre: self.abrir(caminho)
            case .travada: self.descartarAPagina(indoPara: URL(string: Identidade.inicio + caminho))
            case .fica: break
            }
        }
    }

    /// O diálogo por texto não pode fazer um clique antigo navegar na conta seguinte.
    func irParaTarefaDoWidget(_ id: String, titular: String) {
        guard tarefaDoWidgetAutorizada(id, titular: titular) else { return }
        let geracao = geracaoDoResumo
        pedirParaLargar { [weak self] como in
            guard let self, self.tarefaDoWidgetAutorizada(id, titular: titular, geracao: geracao) else { return }
            let caminho = "tarefas?tarefa=\(id)"
            switch como {
            case .livre: self.abrir(caminho)
            case .travada: self.descartarAPagina(indoPara: URL(string: Identidade.inicio + caminho))
            case .fica: break
            }
        }
    }

    func tarefaDoWidgetAutorizada(_ id: String, titular: String, geracao: Int? = nil) -> Bool {
        (geracao == nil || geracao == geracaoDoResumo) && !terminandoSaida && !resumoBloqueado && conta == titular &&
            widget?.permiteAbrir(id, titular: titular) == true
    }

    public func abrir(_ caminho: String = "") {
        guard !terminandoSaida, let url = URL(string: Identidade.inicio + caminho) else { return }
        webView.load(URLRequest(url: url))
    }

    private func decidir(_ url: URL, _ tipo: TipoDeNavegacao, quadroPrincipal: Bool) -> Bool {
        // Também a página não navega sozinha no meio da saída.
        guard !terminandoSaida else { return false }
        switch PoliticaDeNavegacao.decidir(url, tipo: tipo, quadroPrincipal: quadroPrincipal) {
        case .permitir: return true
        case .abrirNoNavegador: abrirExterno(url)
        case .recusar: registro.notice("navegação recusada")
        }
        return false
    }
}

extension Casca: WKScriptMessageHandlerWithReply {
    public func userContentController(
        _ userContentController: WKUserContentController, didReceive mensagem: WKScriptMessage
    ) async -> (Any?, String?) {
        let origem = mensagem.frameInfo.securityOrigin
        guard
            Origem.aceita(
                esquema: origem.protocol, host: origem.host, porta: origem.port,
                quadroPrincipal: mensagem.frameInfo.isMainFrame)
        else { return recusar(.origemRecusada) }
        // Quem perguntou. Trocada a janela enquanto a resposta vinha, nada chega a ela.
        let quemPediu = mensagem.webView
        let resposta = await atender(mensagem.body, de: quemPediu)
        guard quemPediu === webView else { return (nil, "janela_descartada") }
        return (servicoLocal ? Ponte.comServicoParado(resposta.0) : resposta.0, resposta.1)
    }

    private func atender(_ corpo: Any, de quemPediu: WKWebView?) async -> (Any?, String?) {
        switch Ponte.ler(corpo) {
        case .failure(let recusa): return recusar(recusa)
        case .success(let pedido) where recusaDuranteASaida(pedido) != nil:
            return (recusaDuranteASaida(pedido).map { responder($0) }, nil)
        case .success(.consultar(let nome, let parametros)):
            let titular = conta
            let resposta = await servico.consultar(nome, parametros: parametros, tela: tela)
            await observarRecusa(resposta.resultado)
            imagensVistas.acompanharCapas(nome, resposta, antes: titular, agora: conta)
            return (responder(resposta), nil)
        case .success(.consultarEmLote(let consultas)):
            let titular = conta
            let respostas = await servico.consultarEmLote(consultas, tela: tela)
            for resposta in respostas { await observarRecusa(resposta.resultado) }
            for (consulta, resposta) in zip(consultas, respostas) {
                imagensVistas.acompanharCapas(consulta.nome, resposta, antes: titular, agora: conta)
            }
            return (Ponte.resposta(lote: respostas), nil)
        case .success(.preverExtrato(let corpo)):
            let resposta = await servico.preverExtrato(corpo, tela: tela)
            await observarRecusa(resposta.resultado)
            return (Ponte.resposta(resposta.resultado, hora: resposta.hora, limiteDaResposta: 4_000_000), nil)
        case .success(.conta):
            let resposta = await servico.conta(tela: tela)
            if case .conta(let atual) = resposta.resultado { seguir(atual, de: quemPediu) }
            return (responder(resposta), nil)
        case .success(.copia(let pedido)):
            guard quemPediu === webView, let copia else { return recusar(.tipoDesconhecido) }
            let geracao = geracaoDoResumo
            let pronto: PedidoDaCopiaNaPonte
            if case .capaGuardarNativa(let id, let transferencia, let versao, let focoX, let focoY) = pedido {
                guard let miniatura = drive?.miniaturaDaCapa(transferencia: transferencia, objeto: id) else {
                    return (Ponte.resposta(.falha(codigo: "invalido", mensagem: "A imagem não está mais disponível.")), nil)
                }
                pronto = .capaGuardar(id: id, versao: versao, focoX: focoX, focoY: focoY,
                                      tipo: tipoDaMiniatura(miniatura), bytes: miniatura)
            } else { pronto = pedido }
            let resposta = await copia.responder(pronto, tela: tela)
            await observarRecusa(resposta.resultado)
            if case .motor = pedido, quemPediu === webView, geracao == geracaoDoResumo {
                switch resposta.resultado {
                case .falha(let codigo, _) where codigo.hasPrefix("copia_trancada"): chaveDaCopiaPresa = true
                case .dados: chaveDaCopiaPresa = false
                default: break
                }
            }
            // A leitura do serviço leva a relação junto; a gravação local só replaneja.
            if case .dados = resposta.resultado, case .motor(let motor) = pedido {
                if case .ler = motor, !terminandoSaida, quemPediu === webView,
                   geracao == geracaoDoResumo { resumoBloqueado = false }
                if case .receber = motor { acompanharAlertas(consultando: true) }
                if case .gravar = motor { acompanharAlertas(consultando: false) }
            }
            return (responder(resposta), nil)
        case .success(.drive(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            guard let drive else {
                return (Ponte.resposta(.falha(codigo: "indisponivel", mensagem: "Os arquivos ainda não estão disponíveis.")), nil)
            }
            let titular = conta
            let lida = await drive.responder(pedido, tela: tela, janela: webView.window)
            await observarRecusa(lida.resultado)
            return (responder(imagensVistas.conferir(pedido, lida, antes: titular, agora: conta)), nil)
        case .success(.privada(let nome, let entrada)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            if nome == "copiarNoCofre" {
                guard let objeto = (try? JSONSerialization.jsonObject(with: entrada)) as? [String: Any],
                      Set(objeto.keys) == ["text"], let texto = objeto["text"] as? String,
                      texto.utf8.count <= 65_536 else { return recusar(.campoInvalido) }
                guard copiarNaArea(texto) else {
                    return (responder(RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "Não foi possível copiar."))), nil)
                }
                return (responder(RespostaDoServico(.dados(Data(#"{"data":{"copiado":true}}"#.utf8)))), nil)
            }
            return (responder(await servico.privada(nome, entrada: entrada, tela: tela)), nil)
        case .success(.saida(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            return (responder(await atenderASaida(pedido)), nil)
        case .success(.diagnostico(let aviso)):
            await servico.diagnosticar(aviso, tela: tela)
            return (Ponte.resposta(.dados(Data("null".utf8))), nil)
        case .success(.alertas(let pedido)):
            return (responder(await atenderOsAlertas(pedido)), nil)
        case .success(.widget(let acao)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            if acao == "ajustes" {
                guard widget != nil, let abrirAjustesDoWidget else { return recusar(.campoInvalido) }
                abrirAjustesDoWidget()
            }
            let dados = try? JSONSerialization.data(withJSONObject: ["disponivel": widget != nil])
            return (Ponte.resposta(.dados(dados ?? Data("null".utf8))), nil)
        case .success(.ajustesDaCaptura):
            guard quemPediu === webView, let abrirAjustesDaCaptura else { return recusar(.origemRecusada) }
            abrirAjustesDaCaptura()
            return (Ponte.resposta(.dados(Data("null".utf8))), nil)
        case .success(.resumoDaBarra(let resumo)):
            guard quemPediu === webView, receberResumoDaBarra(resumo)
            else { return recusar(.campoInvalido) }
            return (Ponte.resposta(.dados(Data("null".utf8))), nil)
        case .success(.comandos(let comandos)):
            guard quemPediu === webView, !terminandoSaida else { return recusar(.origemRecusada) }
            aoMudarComandos?(comandos)
            return (Ponte.resposta(.dados(Data("null".utf8))), nil)
        case .success(.atualizacao(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            return (responder(await atenderAAtualizacao(pedido)), nil)
        case .success(.enviar(let operacao)):
            enviando += 1
            defer { enviando -= 1 }
            let resposta = await servico.enviar(operacao, tela: tela)
            await observarRecusa(resposta.resultado)
            if case .recibo = resposta.resultado { acompanharAlertas(consultando: true) }
            return (responder(resposta), nil)
        case .success(.acesso):
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.entrar):
            return await continuar(quemPediu)
        case .success(.cancelarEntrada):
            return await responder(await entrada.cancelar(), a: quemPediu)
        case .success(.abrirDriveGoogle):
            // A página só pede a tela fixa; não escolhe origem nem acrescenta identificadores.
            guard quemPediu === webView, let aceite else { return recusar(.tipoDesconhecido) }
            abrirExterno(aceite.deletingLastPathComponent().appendingPathComponent("drive"))
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.abrirAgendaGoogle):
            guard quemPediu === webView, let aceite else { return recusar(.tipoDesconhecido) }
            abrirExterno(aceite.deletingLastPathComponent().appendingPathComponent("agenda"))
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.abrirConfirmacaoDeEmail):
            // Meu perfil tem o aviso com o campo do código; sem sessão, o navegador pede a entrada.
            guard quemPediu === webView, let aceite else { return recusar(.tipoDesconhecido) }
            abrirExterno(aceite.deletingLastPathComponent().appendingPathComponent("ajustes/perfil"))
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.abrirConexoes):
            // Tela fixa, onde a chave de um serviço é colada. A marca só faz a web abrir o campo.
            guard quemPediu === webView, let aceite,
                var endereco = URLComponents(
                    url: aceite.deletingLastPathComponent().appendingPathComponent("ajustes/conexoes"),
                    resolvingAgainstBaseURL: false)
            else { return recusar(.tipoDesconhecido) }
            endereco.queryItems = [URLQueryItem(name: "conectar", value: "chave")]
            if let url = endereco.url { abrirExterno(url) }
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.abrirCriacaoDeConta):
            // Como as duas acima: tela fixa. A marca só faz a web dizer para voltar ao aplicativo.
            guard quemPediu === webView, let aceite,
                var endereco = URLComponents(
                    url: aceite.deletingLastPathComponent().appendingPathComponent("criar-conta"),
                    resolvingAgainstBaseURL: false)
            else { return recusar(.tipoDesconhecido) }
            endereco.queryItems = [URLQueryItem(name: "origem", value: "app")]
            if let url = endereco.url { abrirExterno(url) }
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.entradaDoApp):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            return (Ponte.resposta(await entrada.opcoesDaEntrada()), nil)
        case .success(.entrarComSenha(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            return await concluirEntrada(await entrada.entrarComSenha(pedido), em: "", a: quemPediu)
        case .success(.criarConta(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            return await concluirEntrada(
                await entrada.entrarComSenha(pedido), em: "primeiro-acesso", a: quemPediu)
        case .success(.recuperarSenha(let email, let desafio)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            if let recusa = await entrada.recuperarSenha(email: email, desafio: desafio) {
                return (Ponte.resposta(recusa), nil)
            }
            return (Ponte.resposta(.dados(Data("{}".utf8))), nil)
        case .success(.conectarPorChave(let pedido)):
            guard quemPediu === webView else { return recusar(.origemRecusada) }
            return (responder(await servico.conectarPorChave(pedido, tela: tela)), nil)
        case .success(.abrirDocumento(let documento)):
            // O endereço é o do serviço, e o nome vem da lista fechada da ponte.
            guard quemPediu === webView, let aceite else { return recusar(.tipoDesconhecido) }
            abrirExterno(aceite.deletingLastPathComponent().appendingPathComponent(documento.rawValue))
            return await responder(await entrada.situacao(), a: quemPediu)
        case .success(.abrirAceite):
            // O endereço é o do app: a página não diz para onde o navegador vai.
            if let aceite { abrirExterno(aceite) }
            return await responder(await entrada.situacao(), a: quemPediu)
        }
    }

    /// "Continuar" depois de uma atualização abre o acesso e a chave da cópia na mesma ação: o
    /// macOS pergunta pelos dois. Recusar um não desfaz o outro.
    func continuar(_ quemPediu: WKWebView?) async -> (Any?, String?) {
        let estavaTrancado = await entrada.situacao().estado == .trancado
        let situacao = await entrada.entrar()
        let resposta = await responder(situacao, a: quemPediu)
        if estavaTrancado, situacao.estado == .conectado, quemPediu === webView {
            await copia?.destrancarAoContinuar()
        }
        return resposta
    }

    /// Toda resposta sobre a entrada passa por aqui. Entrando de novo sem recarregar, qualquer uma
    /// delas pode ser a primeira a contar que o acesso agora é de outra conta.
    private func responder(_ situacao: SituacaoDoAcesso, a quemPediu: WKWebView?) async -> (Any?, String?) {
        if situacao.estado == .conectado, let atual = await entrada.conta() {
            seguir(atual, de: quemPediu)
        }
        return (Ponte.resposta(situacao), nil)
    }

    /// Aberta a conta, a janela da entrada sai inteira, com a senha e o histórico dela, e a nova
    /// já carrega no destino. A página não navega: ela não sabe quando a troca terminou. A mesma
    /// conta de volta, como no acesso pausado, deixa a janela e o que está escrito nela, e a página
    /// segue como na volta do navegador.
    private func concluirEntrada(_ fim: FimDaEntrada, em destino: String, a quemPediu: WKWebView?)
        async -> (Any?, String?)
    {
        switch fim {
        case .recusa(let recusa): return (Ponte.resposta(recusa), nil)
        case .acesso(let situacao):
            // A resposta atrasada de uma janela já trocada não mexe na que está aberta.
            guard quemPediu === webView else { return (Ponte.resposta(situacao), nil) }
            let anterior = conta
            let resposta = await responder(situacao, a: quemPediu)
            if situacao.estado == .conectado, !terminandoSaida, anterior == nil || anterior != conta {
                descartarAPagina(indoPara: URL(string: Identidade.inicio + destino))
            }
            return resposta
        }
    }

    /// Com outra conta, a janela antiga é invalidada antes de qualquer resposta sair.
    func seguir(_ atual: String, de quemPediu: WKWebView?) {
        // A resposta atrasada de uma janela já trocada não diz mais de quem é a tela.
        guard quemPediu === webView else { return }
        let anterior = conta
        conta = atual
        // Antes de qualquer outra coisa da conta nova, nada da anterior toca.
        if let anterior, anterior != atual { esquecerAlertas(de: anterior) }
        if anterior != atual { copia?.contaMudou(de: anterior, para: atual) }
        if let anterior, anterior != atual { descartarAPagina() }
        // Ao abrir: o que sobrou de outra conta sai, e a relação desta é lida.
        if anterior != atual, let alertas {
            Task { [weak self] in
                await alertas.manterSoDa(conta: atual)
                self?.acompanharAlertas(consultando: true)
            }
        }
    }

    func registrarFalhaDaSaida() {
        registro.error("saída da conta falhou")
    }

    /// Falha dupla: a saída não aconteceu e a anotação dela também não saiu. A próxima abertura
    /// conta de novo antes de apagar qualquer coisa.
    func registrarSaidaQueFicouAnotada() {
        registro.fault("a saída não aconteceu e a anotação dela ficou para a próxima abertura")
    }

    private func responder(_ resposta: RespostaDoServico) -> [String: Any] {
        Ponte.resposta(resposta.resultado, hora: resposta.hora)
    }

    private func recusar(_ recusa: RecusaDaPonte) -> (Any?, String?) {
        recusas += 1
        registro.notice("mensagem recusada: \(recusa.rawValue, privacy: .public) (\(self.recusas))")
        return (nil, recusa.rawValue)
    }
}

extension Casca: WKNavigationDelegate, WKUIDelegate {
    public func webView(
        _ webView: WKWebView, decidePolicyFor acao: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = acao.request.url else { return .cancel }
        if acao.shouldPerformDownload, url.scheme == "blob" {
            return paineis.baixa(acao, de: webView) ? .download : .cancel
        }
        // Sem quadro de destino é pedido de janela nova: decide `createWebViewWith`.
        guard let destino = acao.targetFrame else { return .allow }
        let tipo: TipoDeNavegacao =
            switch acao.navigationType {
            case .linkActivated: .clique
            case .backForward: .historico
            default: .outra
            }
        return decidir(url, tipo, quadroPrincipal: destino.isMainFrame) ? .allow : .cancel
    }

    /// `target=_blank` e `window.open`. Nunca há segunda janela.
    public func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for acao: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = acao.request.url, let aceite, !terminandoSaida, acao.sourceFrame.isMainFrame,
            PaineisDoSistema.pedeOAceite(url) {
            abrirExterno(aceite)
        } else if let url = acao.request.url, decidir(url, .janelaNova, quadroPrincipal: true) {
            webView.load(acao.request)
        }
        return nil
    }

    /// Documento novo na janela: o que a tela anterior sabia da conta não vale para ele.
    public func webView(_ webView: WKWebView, didCommit navegacao: WKNavigation!) {
        guard webView === self.webView else { return }
        tela += 1
        drive?.invalidar()
    }

    /// Sem recarga automática: poderia repetir uma gravação em curso. ⌘R recarrega.
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        registro.error("processo de conteúdo encerrado")
    }
}

/// Entrega os arquivos do pacote e a capa escolhida. Fora disso não há nada a buscar.
private final class ServidorDoPacote: NSObject, WKURLSchemeHandler {
    private let pacote: Pacote
    /// Quem fala com o serviço. Só a capa depende dele.
    weak var casca: Casca?
    /// Capas pedidas e ainda sem resposta. Responder a uma tarefa já parada derruba o app.
    private var pendentes = Set<ObjectIdentifier>()

    init(pacote: Pacote) {
        self.pacote = pacote
    }

    func webView(_ webView: WKWebView, start tarefa: any WKURLSchemeTask) {
        if let url = tarefa.request.url, tarefa.request.httpMethod == "GET",
            let numero = RotaDaCapa.numero(url)
        {
            entregarCapa(numero, url, a: tarefa)
            return
        }
        guard let url = tarefa.request.url, let recurso = pacote.recurso(url),
            let resposta = HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: recurso.cabecalhos)
        else {
            tarefa.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        tarefa.didReceive(resposta)
        tarefa.didReceive(recurso.dados)
        tarefa.didFinish()
    }

    func webView(_ webView: WKWebView, stop tarefa: any WKURLSchemeTask) {
        pendentes.remove(ObjectIdentifier(tarefa))
    }

    private func entregarCapa(_ numero: Int, _ url: URL, a tarefa: any WKURLSchemeTask) {
        // A tarefa fica presa a este bloco até o fim: o identificador não passa a ser de outra.
        let chave = ObjectIdentifier(tarefa)
        pendentes.insert(chave)
        Task {
            // Parar a tarefa não cancela o pedido: ele pode estar renovando o acesso do aparelho.
            let capa = await casca?.capa(numero) ?? .semImagem(status: 503)
            guard pendentes.remove(chave) != nil else { return }
            var cabecalhos = ["Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"]
            let status: Int
            var dados = Data()
            switch capa {
            case .imagem(let bytes, let tipo):
                (status, dados) = (200, bytes)
                cabecalhos["Content-Type"] = tipo
                // Como no site: o número da capa nunca muda de imagem, e o serviço não a guarda.
                cabecalhos["Cache-Control"] = "private, max-age=31536000, immutable"
            case .semImagem(let recusa): status = recusa
            }
            cabecalhos["Content-Length"] = String(dados.count)
            guard let resposta = HTTPURLResponse(
                url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: cabecalhos)
            else {
                tarefa.didFailWithError(URLError(.badServerResponse))
                return
            }
            tarefa.didReceive(resposta)
            tarefa.didReceive(dados)
            tarefa.didFinish()
        }
    }
}
