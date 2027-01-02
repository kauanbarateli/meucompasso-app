import Acesso
import AppKit
@testable import Casca
import DadosLocais
import Foundation
import ShellKit
import WebKit
import XCTest

/// A casca com um WebKit de verdade, sobre um pacote mínimo feito aqui.
@MainActor
final class CascaTests: XCTestCase {
    private var pasta: URL!
    private var servico: ServicoFalso!
    private var abertos: [URL] = []
    private var entrada: EntradaFalsa!
    private var casca: Casca!

    override func setUp() async throws {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(
            at: pasta.appendingPathComponent("assets"), withIntermediateDirectories: true)
        // Como o Vite escreve: módulo e folha com `crossorigin`. O script solto é a armadilha.
        try escrever(
            "index.html",
            """
            <!doctype html><html><head><meta charset="utf-8"><title>Ensaio</title>
            <script type="module" crossorigin src="/assets/app.js"></script>
            <link rel="stylesheet" crossorigin href="/assets/app.css">
            </head><body><script>window.solto = true</script>
            <a id="fora" href="https://exemplo.invalid/ajuda">fora</a>
            <a id="nova" href="https://exemplo.invalid/nova" target="_blank">nova</a></body></html>
            """)
        try escrever(
            "assets/app.js",
            """
            window.bloqueios = [];
            document.addEventListener('securitypolicyviolation', (e) => bloqueios.push(e.effectiveDirective));
            window.pronto = true;
            """)
        try escrever("assets/app.css", "body { margin-top: 7px }")
        servico = ServicoFalso()
        entrada = EntradaFalsa()
        abertos = []
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: servico, entrada: entrada,
            aceite: URL(string: "https://servico.exemplo.invalid/aceite"), dados: .nonPersistent(),
            abrirExterno: { [unowned self] in abertos.append($0) })
        casca.abrir()
        try await esperar("window.pronto === true")
    }

    override func tearDown() async throws {
        try FileManager.default.removeItem(at: pasta)
    }

    func testContinuarEEditarAntesDeVoltarAoMacNaoPrendeOProximoPedido() async throws {
        // A escolha pode vir antes de o Swift receber a primeira resposta do WebKit.
        _ = try await js("""
            window.addEventListener('casca:largar', e => {
                e.preventDefault();
                queueMicrotask(() => window.dispatchEvent(new CustomEvent('casca:decidido', { detail: false })));
            }, { once: true });
            """)
        var respostas: [Casca.Largada] = []
        casca.pedirParaLargar { respostas.append($0) }
        try await esperarNativo { !respostas.isEmpty }
        XCTAssertEqual(respostas, [.fica])

        // Sem texto na próxima saída, a decisão anterior não deve voltar.
        casca.pedirParaLargar { respostas.append($0) }
        try await esperarNativo { respostas.count == 2 }
        XCTAssertEqual(respostas, [.fica, .livre])
    }

    func testDescartarDeImediatoSoLiberaOUltimoPedido() async throws {
        _ = try await js("""
            window.addEventListener('casca:largar', e => {
                e.preventDefault();
                window.primeiroPedido = true;
            }, { once: true });
            """)
        var respostas: [Casca.Largada] = []
        casca.pedirParaLargar { respostas.append($0) }
        try await esperar("window.primeiroPedido")
        _ = try await js("""
            window.addEventListener('casca:largar', e => {
                e.preventDefault();
                window.dispatchEvent(new CustomEvent('casca:decidido', { detail: true }));
            }, { once: true });
            """)
        casca.pedirParaLargar { respostas.append($0) }
        try await esperarNativo { respostas.count == 2 }
        XCTAssertEqual(respostas, [.fica, .livre])
    }

    func testPaginaQueFalhaAoResponderNaoPrendeASaida() async throws {
        _ = try await js("window.dispatchEvent = () => { throw new Error('caiu') };")
        var respostas: [Casca.Largada] = []
        casca.pedirParaLargar { respostas.append($0) }
        try await esperarNativo { !respostas.isEmpty }
        XCTAssertEqual(respostas, [.travada])

        // ⌘R continua sendo a saída: a página volta em outra janela web.
        let caida = casca.webView
        casca.recarregar()
        try await esperarNativo { casca.webView !== caida }
        try await esperar("window.pronto === true")
    }

    func testProcessoDaPaginaEncerradoNaoPrendeASaida() async throws {
        let encerrar = Selector(("_killWebContentProcess"))
        try XCTSkipUnless(casca.webView.responds(to: encerrar), "este WebKit não encerra a página a pedido")
        _ = casca.webView.perform(encerrar)
        var respostas: [Casca.Largada] = []
        for vez in 1...2 {
            casca.pedirParaLargar { respostas.append($0) }
            try await esperarNativo { respostas.count == vez }
        }
        XCTAssertFalse(respostas.contains(.fica), "\(respostas)")

        casca.recarregar()
        try await esperar("window.pronto === true")
    }

    func testTextoDoGmailApareceSemInterpretarMarcacao() async throws {
        _ = try await js(
            """
            const corpo = document.createElement('pre');
            corpo.id = 'gmail-sintetico';
            corpo.textContent = '<img src="https://rastreador.invalid/p" onerror="alert(1)">Texto sintetico';
            document.body.append(corpo);
            """)
        let texto = try await js("return document.getElementById('gmail-sintetico').textContent") as? String
        XCTAssertTrue(texto?.contains("Texto sintetico") == true)
        let filhos = try await js("return document.querySelectorAll('#gmail-sintetico img, #gmail-sintetico script, #gmail-sintetico iframe').length") as? Int
        XCTAssertEqual(filhos, 0)
    }

    func testJanelaPassivaPertenceAInstalacaoENaoMudaComAJanela() async throws {
        let nome = "ensaio.janela.\(UUID().uuidString)"
        let preferencias = try XCTUnwrap(UserDefaults(suiteName: nome))
        defer { preferencias.removePersistentDomain(forName: nome) }
        XCTAssertEqual(Casca.deslocamentoDaJanela(preferencias: preferencias, gerar: { 72_000 }), 72_000)
        XCTAssertEqual(Casca.deslocamentoDaJanela(preferencias: preferencias, gerar: { 10_000 }), 72_000)

        let primeiro = try await js("return globalThis.__janelaPassivaDoMac") as? Int
        XCTAssertNotNil(primeiro)
        XCTAssertTrue((0...180_000).contains(primeiro ?? -1))
        casca.descartarAPagina()
        try await esperar("window.pronto === true")
        let depois = try await js("return globalThis.__janelaPassivaDoMac") as? Int
        XCTAssertEqual(depois, primeiro)
    }

    func testAbreOPacotePeloEsquemaProprio() async throws {
        XCTAssertEqual(casca.webView.url?.absoluteString, "pacote://app/")
        let seguro = try await js("return window.isSecureContext")
        XCTAssertEqual(seguro as? Bool, true)
        let margem = try await js("return getComputedStyle(document.body).marginTop")
        XCTAssertEqual(margem as? String, "7px")
    }

    func testRepousoCobreAJanelaEAoAcordarDescartaOConteudoAntesDeRevelar() async throws {
        _ = try await js("window.segredoSintetico = 'prova'; window.addEventListener('casca:proteger', () => { window.segredoSintetico = null; });")
        let avisos = NSWorkspace.shared.notificationCenter
        avisos.post(name: NSWorkspace.willSleepNotification, object: nil)
        XCTAssertTrue(casca.webView.isHidden)
        try await esperar("window.segredoSintetico === null")
        avisos.post(name: NSWorkspace.didWakeNotification, object: nil)
        try await esperarNativo { !self.casca.webView.isHidden }
        let descartado = try await js("return window.segredoSintetico === null")
        XCTAssertEqual(descartado as? Bool, true)
    }

    func testBloqueioDeTelaCobreEApagaAntesDeExibirDeNovo() async throws {
        _ = try await js("window.segredoSintetico = 'prova'; window.addEventListener('casca:proteger', () => { window.segredoSintetico = null; });")
        let aviso = Notification(name: Notification.Name("sintetico")) as NSNotification
        _ = casca.perform(NSSelectorFromString("bloquearTela:"), with: aviso)
        XCTAssertTrue(casca.webView.isHidden)
        try await esperar("window.segredoSintetico === null")
        _ = casca.perform(NSSelectorFromString("desbloquearTela:"), with: aviso)
        try await esperarNativo { !self.casca.webView.isHidden }
        let descartado = try await js("return window.segredoSintetico === null")
        XCTAssertEqual(descartado as? Bool, true)
    }

    func testCopiaPrivadaLimpaSomenteSeNadaFoiCopiadoDepois() async throws {
        let area = NSPasteboard(name: .init("ensaio." + UUID().uuidString))
        defer { area.releaseGlobally() }
        XCTAssertTrue(Casca.copiarPrivado("segredo-sintetico", area: area, prazo: .milliseconds(30)))
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertNotEqual(area.string(forType: .string), "segredo-sintetico")
        XCTAssertTrue(Casca.copiarPrivado("outra-senha-sintetica", area: area, prazo: .milliseconds(30)))
        area.clearContents()
        XCTAssertTrue(area.setString("texto-novo-sintetico", forType: .string))
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(area.string(forType: .string), "texto-novo-sintetico")
    }

    func testAvisoDistribuidoBloqueiaMesmoSemAtivarAJanela() async throws {
        guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true" else {
            throw XCTSkip("Notificação real só no ambiente isolado do GitHub.")
        }
        _ = try await js("window.segredoSintetico = 'prova'; window.addEventListener('casca:proteger', () => { window.segredoSintetico = null; });")
        DistributedNotificationCenter.default().postNotificationName(
            Notification.Name("com.apple.screenIsLocked"), object: nil, userInfo: nil, deliverImmediately: true)
        try await esperarNativo { self.casca.webView.isHidden }
        try await esperar("window.segredoSintetico === null")
        DistributedNotificationCenter.default().postNotificationName(
            Notification.Name("com.apple.screenIsUnlocked"), object: nil, userInfo: nil, deliverImmediately: true)
        try await esperarNativo { !self.casca.webView.isHidden }
    }

    func testCopiaPelaPortaPrivadaNaoChegaAoServico() async throws {
        var copiado: String?
        casca.copiarNaArea = { texto in copiado = texto; return true }
        let resposta = try await postar([
            "contract": Ponte.contrato, "type": "privada", "name": "copiarNoCofre",
            "input": ["text": "segredo-sintetico"],
        ]) as? [String: Any]
        XCTAssertEqual(resposta?["ok"] as? Bool, true)
        XCTAssertEqual(copiado, "segredo-sintetico")
        let nomes = await servico.privadas
        XCTAssertTrue(nomes.isEmpty)
    }

    func testPrivadaNaoSaiDuranteSaidaDaConta() async throws {
        casca.terminandoSaida = true
        let resposta = try await postar([
            "contract": Ponte.contrato, "type": "privada", "name": "abrirSintetico", "input": [:],
        ]) as? [String: Any]
        XCTAssertEqual(resposta?["ok"] as? Bool, false)
        let nomes = await servico.privadas
        XCTAssertTrue(nomes.isEmpty)
    }

    func testPonteLevaOperacaoPrivadaSemPassarPelaCopia() async throws {
        let resposta = try await postar([
            "contract": Ponte.contrato, "type": "privada", "name": "abrirSintetico",
            "input": ["proof": "prova-sintetica"],
        ]) as? [String: Any]
        XCTAssertEqual(resposta?["ok"] as? Bool, true)
        let dados = resposta?["data"] as? [String: Any]
        XCTAssertEqual(dados?["data"] as? String, "resultado-sintetico")
        let nomes = await servico.privadas
        XCTAssertEqual(nomes, ["abrirSintetico"])
    }

    func testAPaginaDoPacoteFalaPelaPonte() async throws {
        let resposta = try await postar(["contract": Ponte.contrato, "type": "consultar", "name": "tarefasDeHoje"])
        XCTAssertEqual((resposta as? [String: Any])?["ok"] as? Bool, true)
        XCTAssertEqual(((resposta as? [String: Any])?["data"] as? [String: Any])?["abertas"] as? Int, 2)
        XCTAssertEqual((resposta as? [String: Any])?["server_time"] as? String, "2026-12-26T03:04:05Z")
        let consultas = await servico.consultas
        XCTAssertEqual(consultas, ["tarefasDeHoje"])
    }

    func testOAvisoDaInterfaceChegaPelaCopiaAoClienteNativo() async throws {
        ServicoDoDiagnostico.limpar()
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServicoDoDiagnostico.self]
        let endereco = try XCTUnwrap(URL(string: "https://diagnostico.exemplo.invalid"))
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(
                endereco: endereco, email: "conta@exemplo.invalid", senha: "ensaio-sintetico"),
            versoes: VersoesDoApp(app: "1.0.0", contrato: 1), sessao: sessao))
        let copia = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: CofreSemItens(), nomes: { [] })
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: copia, entrada: entrada,
            dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
        casca.abrir()
        try await esperar("window.pronto === true")

        let resposta = try await postar([
            "contract": Ponte.contrato, "type": "diagnostico",
            "code": "falha_interface", "screen": "tarefas",
        ])
        XCTAssertEqual((resposta as? [String: Any])?["ok"] as? Bool, true)

        let aviso = try XCTUnwrap(ServicoDoDiagnostico.aviso())
        XCTAssertEqual(aviso.caminho, "/api/operacao/diagnostico")
        XCTAssertEqual(aviso.metodo, "POST")
        XCTAssertEqual(aviso.campos, ["code": "falha_interface", "screen": "tarefas"])
        XCTAssertNil(aviso.prova)
    }

    func testAPaginaPerguntaAContaELevaOsParametros() async throws {
        let conta = try await postar(["contract": Ponte.contrato, "type": "conta"])
        XCTAssertEqual((conta as? [String: Any])?["account"] as? String, "conta-de-ensaio")
        let id = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12"
        _ = try await postar([
            "contract": Ponte.contrato, "type": "consultar", "name": "detalheDaTarefa",
            "params": ["id": id],
        ])
        let parametros = await servico.parametros
        XCTAssertEqual(parametros, [["id": id]])
        let recusa = try await recusaDe(
            "window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'conta', account: 'outra'})")
        XCTAssertEqual(recusa, "campo_invalido")
    }

    func testAPaginaPerguntaEPedeAEntrada() async throws {
        for (tipo, situacao) in [("acesso", "entrada"), ("entrar", "entrando"), ("cancelarEntrada", "entrada")] {
            let resposta = try await postar(["contract": Ponte.contrato, "type": tipo]) as? [String: Any]

            XCTAssertEqual((resposta?["access"] as? [String: Any])?["status"] as? String, situacao, tipo)
        }
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, ["entrar", "cancelar"])
        XCTAssertEqual(abertos, [])
    }

    func testCriarContaAbreNoNavegadorATelaFixaDoServico() async throws {
        _ = try await postar(["contract": Ponte.contrato, "type": "abrirCriacaoDeConta"])
        XCTAssertEqual(abertos.map(\.absoluteString), ["https://servico.exemplo.invalid/criar-conta?origem=app"])
    }

    func testAChaveAbreNoNavegadorAsConexoesDoServico() async throws {
        _ = try await postar(["contract": Ponte.contrato, "type": "abrirConexoes"])
        XCTAssertEqual(abertos.map(\.absoluteString), ["https://servico.exemplo.invalid/ajustes/conexoes?conectar=chave"])
    }

    func testConfirmarOEmailAbreNoNavegadorMeuPerfilDoServico() async throws {
        _ = try await postar(["contract": Ponte.contrato, "type": "abrirConfirmacaoDeEmail"])
        XCTAssertEqual(abertos.map(\.absoluteString), ["https://servico.exemplo.invalid/ajustes/perfil"])
    }

    func testOAceiteAbreNoNavegadorOEnderecoDoAppENaoOQueAPaginaDiz() async throws {
        _ = try await postar(["contract": Ponte.contrato, "type": "abrirAceite"])
        let recusa = try await recusaDe(
            "window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'abrirAceite', url: 'https://exemplo.invalid/'})")

        XCTAssertEqual(recusa, "campo_invalido")
        XCTAssertEqual(abertos.map(\.absoluteString), ["https://servico.exemplo.invalid/aceite"])
    }

    func testPaginaCarregadaDeNovoEOutraTela() async throws {
        let pedir =
            "return await window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'consultar', name: 'tarefasDeHoje'})"
        _ = try await js(pedir)
        _ = try await js(pedir)
        _ = try await js("window.velha = true")
        casca.webView.reload()
        try await esperar("window.velha === undefined && window.pronto === true")
        _ = try await js(pedir)

        let telas = await servico.telas
        XCTAssertEqual(telas[0], telas[1])
        XCTAssertGreaterThan(telas[2], telas[1])
    }

    func testMensagemForaDaListaERecusadaSemChegarAoServico() async throws {
        for (mensagem, classe) in [
            ("{contract: 'ponte-mac/v1', type: 'apagarTudo'}", "tipo_desconhecido"),
            ("{contract: 'ponte-mac/v1', type: 'consultar', name: 3}", "campo_invalido"),
            ("{contract: 'ponte-mac/v1', type: 'consultar', name: new Date()}", "mensagem_invalida"),
            ("{contract: 'ponte-mac/v1', type: 'consultar', name: NaN}", "mensagem_invalida"),
            ("{contract: 'ponte-mac/v1', type: 'consultar', name: undefined}", "campo_invalido"),
            ("{contract: 'ponte-mac/v1', type: 'consultar', name: 'x'.repeat(1048576)}", "grande_demais"),
        ] {
            let recusa = try await recusaDe("window.webkit.messageHandlers.ponte.postMessage(\(mensagem))")
            XCTAssertEqual(recusa, classe, mensagem.prefix(80).description)
        }
        let consultas = await servico.consultas
        XCTAssertEqual(consultas, [])
    }

    func testPaginaRemotaNaJanelaNaoUsaAPonte() async throws {
        // Sem a política de navegação, para provar que a ponte se defende sozinha.
        casca.webView.navigationDelegate = nil
        casca.webView.loadHTMLString("<p>remota</p>", baseURL: URL(string: "https://remoto.invalid/"))
        try await esperar("location.origin === 'https://remoto.invalid'")

        let recusa = try await recusaDe(
            "window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'consultar', name: 'tarefasDeHoje'})")

        XCTAssertEqual(recusa, "origem_recusada")
        let consultas = await servico.consultas
        XCTAssertEqual(consultas, [])
    }

    func testQuadroDentroDaPaginaNaoUsaAPonte() async throws {
        casca.webView.navigationDelegate = nil
        let quadro = """
            <script>window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'consultar', name: 'tarefasDeHoje'})
            .then(() => parent.postMessage('aceita', '*'), (e) => parent.postMessage(e.message, '*'))</script>
            """
        casca.webView.loadHTMLString(
            "<script>addEventListener('message', (e) => window.doQuadro = e.data)</script><iframe srcdoc=\"\(quadro.replacingOccurrences(of: "\"", with: "&quot;"))\"></iframe>",
            baseURL: URL(string: "pacote://app/quadro"))
        try await esperar("typeof window.doQuadro === 'string'")

        let resposta = try await js("return window.doQuadro")
        XCTAssertEqual(resposta as? String, "origem_recusada")
        let consultas = await servico.consultas
        XCTAssertEqual(consultas, [])
    }

    func testAPoliticaDeConteudoBarraScriptSoltoERede() async throws {
        let solto = try await js("return typeof window.solto")
        XCTAssertEqual(solto as? String, "undefined")
        let pedido = try await js(
            "try { await fetch('https://exemplo.invalid/'); return 'saiu' } catch { return 'barrado' }")
        XCTAssertEqual(pedido as? String, "barrado")
        try await esperar("window.bloqueios.includes('connect-src')")
    }

    func testLinkExternoAbreNoNavegadorEAJanelaNaoMudaDePagina() async throws {
        for id in ["fora", "nova"] {
            _ = try await js("document.getElementById('\(id)').click()")
        }
        try await esperarNativo { self.abertos.count == 2 }
        XCTAssertEqual(
            abertos.map(\.absoluteString).sorted(),
            ["https://exemplo.invalid/ajuda", "https://exemplo.invalid/nova"])
        XCTAssertEqual(casca.webView.url?.absoluteString, "pacote://app/")
    }

    func testScriptNaoLevaAJanelaEmbora() async throws {
        _ = try await js("location.assign('https://exemplo.invalid/fuga')")
        try await Task.sleep(for: .milliseconds(500))
        let pronto = try await js("return window.pronto")
        XCTAssertEqual(pronto as? Bool, true)
        XCTAssertEqual(casca.webView.url?.absoluteString, "pacote://app/")
        XCTAssertEqual(abertos, [])
    }

    // MARK: - Apoio

    // MARK: - Voltar

    /// A escreve numa tela, sai, B entra e volta: nada de A aparece, e nenhuma gravação sai com o
    /// texto de A.
    func testDepoisDeTrocarDeContaNenhumaVoltaTrazAPaginaAnterior() async throws {
        // Como no app, a janela web é o conteúdo de uma janela, aqui fora da tela.
        let janela = NSWindow(
            contentRect: casca.webView.frame, styleMask: [.titled], backing: .buffered, defer: true)
        janela.isReleasedWhenClosed = false
        janela.contentView = casca.webView
        casca.webView.pageZoom = 1.2
        let deA = casca.webView
        await servico.passarASer("conta-a")
        _ = try await postar(["contract": Ponte.contrato, "type": "conta"])
        try await escreverNumaTela("texto de A")
        try await sairDaPagina()
        await servico.passarASer("conta-b")
        // Como a página de B faz ao abrir. Sem esperar a resposta: a página pode ser trocada.
        _ = try await js(
            "window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'conta'}); return true")
        for _ in 0..<200 where await servico.contasPedidas < 2 { try await Task.sleep(for: .milliseconds(25)) }

        try await voltarDeTodoJeito()

        let escrito = try await js("return document.body.dataset.escrito ?? ''")
        XCTAssertEqual(escrito as? String, "")
        // O "Salvar" de quem estiver na tela: nada de A pode sair.
        _ = try? await js(
            """
            const titulo = document.body.dataset.escrito;
            if (titulo) await window.webkit.messageHandlers.ponte.postMessage({
              contract: 'ponte-mac/v1', type: 'enviar', operation: {
                contract: 'sync/v1', command: 'criarTarefa', observed_version: null, after: null,
                operation_id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12',
                entity_id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13',
                created_at: '2026-12-26T03:04:05Z', changes: { title: { next: titulo } } } });
            """)
        let enviados = await servico.enviados
        XCTAssertEqual(enviados, [])
        XCTAssertNil(casca.webView.backForwardList.backItem, "o histórico da conta anterior ficou")
        XCTAssertFalse(casca.webView === deA, "a janela web da conta anterior ficou")
        XCTAssertTrue(janela.contentView === casca.webView, "a janela ficou sem a página nova")
        XCTAssertEqual(casca.webView.pageZoom, 1.2, accuracy: 0.001)
    }

    /// Sem troca de conta também não há volta a um documento largado.
    func testVoltarNaoReviveUmaPaginaLargada() async throws {
        try await escreverNumaTela("texto largado")
        try await sairDaPagina()

        try await voltarDeTodoJeito()

        let escrito = try await js("return document.body.dataset.escrito ?? ''")
        XCTAssertEqual(escrito as? String, "")
    }

    /// Trocar de tela é a mesma página: ali o voltar continua valendo.
    func testVoltarEntreTelasDaMesmaPaginaContinuaValendo() async throws {
        try await escreverNumaTela("mesma página")

        casca.webView.goBack()

        try await esperar("location.pathname === '/' && document.body.dataset.escrito === 'mesma página'")
    }

    /// Uma tela aberta pelo menu, com algo escrito nela.
    /// Conta, consulta e envio em voo na troca de conta: nada chega à janela descartada, a conta
    /// atrasada não desfaz a troca, e o envio já feito vai uma vez só.
    func testRespostaAtrasadaNaoChegaAJanelaDescartada() async throws {
        await servico.passarASer("conta-a")
        _ = try await postar(["contract": Ponte.contrato, "type": "conta"])
        let deA = casca.webView
        await servico.segurar(true)
        _ = try await js(
            """
            window.chegou = [];
            const pedir = (mensagem) =>
              window.webkit.messageHandlers.ponte.postMessage({ contract: 'ponte-mac/v1', ...mensagem })
                .then((r) => chegou.push(JSON.stringify(r)), (e) => chegou.push('recusa: ' + e.message));
            pedir({ type: 'conta' });
            pedir({ type: 'consultar', name: 'detalheDaTarefa', params: { id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13' } });
            pedir({ type: 'consultarLote', queries: [{ name: 'detalheDaTarefa', params: { id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13' } }] });
            pedir({ type: 'privada', name: 'bloquearCofre', input: { id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13' } });
            pedir({ type: 'enviarPrivado', operation: {
              contract: 'sync/v1', command: 'editarTarefa', observed_version: 1, after: null,
              operation_id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14',
              entity_id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13',
              created_at: '2026-12-26T03:04:05Z', changes: { title: { next: 'texto sintético' } } } });
            pedir({ type: 'enviar', operation: {
              contract: 'sync/v1', command: 'criarTarefa', observed_version: null, after: null,
              operation_id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12',
              entity_id: '0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13',
              created_at: '2026-12-26T03:04:05Z', changes: { title: { next: 'texto de A' } } } });
            """)
        for _ in 0..<200 where await servico.emVoo < 6 { try await Task.sleep(for: .milliseconds(25)) }
        let emVoo = await servico.emVoo
        XCTAssertEqual(emVoo, 6)
        await servico.segurar(false)
        await servico.passarASer("conta-b")
        _ = try await js(
            """
            window.webkit.messageHandlers.ponte.postMessage({ contract: 'ponte-mac/v1', type: 'conta' })
              .then((r) => chegou.push(JSON.stringify(r)), (e) => chegou.push('recusa: ' + e.message));
            """)
        try await esperarNativo { casca.webView !== deA }
        let deB = casca.webView

        await servico.soltar()

        var chegou: [String] = []
        for _ in 0..<200 where chegou.count < 7 {
            try await Task.sleep(for: .milliseconds(25))
            chegou = try await deA.callAsyncJavaScript("return window.chegou", contentWorld: .page) as? [String] ?? []
        }
        XCTAssertEqual(chegou.count, 7, "cada pedido precisa chegar a uma resposta ou recusa")
        XCTAssertEqual(chegou.filter { !$0.hasPrefix("recusa: ") }, [], "a janela descartada recebeu resposta")
        XCTAssertTrue(casca.webView === deB, "a resposta atrasada desfez a troca")
        let enviados = await servico.enviados
        XCTAssertEqual(enviados.count, 2)
    }

    /// Entrar de novo não recarrega a página: é a pergunta sobre o acesso que descobre a volta.
    func testEntrarDeNovoTrocaAJanelaSoQuandoAContaEOutra() async throws {
        await servico.passarASer("conta-a")
        _ = try await postar(["contract": Ponte.contrato, "type": "conta"])
        let deA = casca.webView
        try await escreverNumaTela("texto de A")

        await entrada.conectar("conta-a")
        _ = try await postar(["contract": Ponte.contrato, "type": "acesso"])
        XCTAssertTrue(casca.webView === deA, "a mesma conta perdeu a página")
        let escrito = try await js("return document.body.dataset.escrito ?? ''")
        XCTAssertEqual(escrito as? String, "texto de A")

        await entrada.conectar("conta-b")
        let recusa = try await recusaDe(
            "window.webkit.messageHandlers.ponte.postMessage({contract: 'ponte-mac/v1', type: 'acesso'})")
        XCTAssertEqual(recusa, "janela_descartada")
        XCTAssertFalse(casca.webView === deA, "a janela web da conta anterior ficou")
        XCTAssertNil(casca.webView.backForwardList.backItem)
    }

    /// Deixa a janela presa a uma conta, com o que ela tiver escrito.
    private func janelaDe(_ conta: String) async throws -> WKWebView {
        await servico.passarASer(conta)
        await entrada.conectar(conta)
        // Se a janela era de outra conta, esta pergunta a troca, e a nova ainda vai carregar.
        _ = try? await postar(["contract": Ponte.contrato, "type": "conta"])
        try await esperar("window.pronto === true")
        _ = try await postar(["contract": Ponte.contrato, "type": "conta"])
        try await escreverNumaTela("texto de \(conta)")
        return casca.webView
    }

    private func pedidoDaPonte(_ tipo: String) -> String {
        let documento = tipo == "abrirDocumento" ? ", document: 'termos'" : ""
        return "window.webkit.messageHandlers.ponte.postMessage({contract: '\(Ponte.contrato)', type: '\(tipo)'\(documento)})"
    }

    /// Toda resposta sobre a entrada confere a conta: com outra, a janela antiga sai antes de a
    /// resposta chegar a ela; com a mesma, a página fica como está.
    /// Com a conta aberta, a janela que tinha a senha sai inteira, e a nova vai para o destino.
    func testEntrarECriarContaTrocamAJanelaPeloDestino() async throws {
        for (tipo, entrada, pedido, destino, conta) in [
            ("entrarComSenha", "{email: 'pessoa@exemplo.invalid', senha: 'sintetica'}",
             "entrada com senha", "/", "conta-a"),
            ("criarConta",
             "{nome: 'Pessoa', email: 'pessoa@exemplo.invalid', senha: 'sintetica', aceite: {termos: 1}}",
             "conta nova com senha", "/primeiro-acesso", "conta-b"),
        ] {
            await self.entrada.desconectar()
            await self.entrada.aceitarSenha(de: conta)
            let antiga = casca.webView

            let recusa = try await recusaDe(
                "window.webkit.messageHandlers.ponte.postMessage({contract: '\(Ponte.contrato)', type: '\(tipo)', input: \(entrada)})")

            XCTAssertEqual(recusa, "janela_descartada", tipo)
            XCTAssertFalse(casca.webView === antiga, tipo)
            try await esperar("window.pronto === true", tipo)
            XCTAssertEqual(casca.webView.url?.path, destino, tipo)
            let ultimo = await self.entrada.pedidos.last
            XCTAssertEqual(ultimo, pedido, tipo)
        }
        let quantos = await entrada.pedidos.count
        XCTAssertEqual(quantos, 2)
    }

    private var pedirComSenha: String {
        "window.webkit.messageHandlers.ponte.postMessage({contract: '\(Ponte.contrato)', type: 'entrarComSenha', input: {email: 'pessoa@exemplo.invalid', senha: 'sintetica'}})"
    }

    /// Acesso pausado: a mesma conta volta, e o que estava escrito fica, como pelo navegador.
    func testSenhaDaMesmaContaNaoTrocaAJanelaNemPerdeOTexto() async throws {
        let janela = try await janelaDe("conta-a")
        await entrada.aceitarSenha(de: "conta-a")

        let resposta = try await recusaDe(pedirComSenha)

        XCTAssertEqual(resposta, "aceita")
        XCTAssertTrue(casca.webView === janela)
        let escrito = try await js("return document.body.dataset.escrito ?? ''")
        XCTAssertEqual(escrito as? String, "texto de conta-a")
    }

    /// A primeira fica segurada, a segunda entra, a pessoa escreve, e só então a primeira volta.
    func testRespostaAtrasadaDeUmaEntradaNaoDescartaAJanelaNova() async throws {
        await entrada.aceitarSenha(de: "conta-a")
        await entrada.segurarAProxima()
        _ = try await js("\(pedirComSenha).catch(() => {}); return true")
        try await esperarAPrimeira()

        _ = try await recusaDe(pedirComSenha)
        try await esperar("window.pronto === true")
        try await escreverNumaTela("texto da pessoa")
        let nova = casca.webView
        await entrada.soltar()
        try await Task.sleep(for: .milliseconds(300))

        XCTAssertTrue(casca.webView === nova)
        let escrito = try await js("return document.body.dataset.escrito ?? ''")
        XCTAssertEqual(escrito as? String, "texto da pessoa")
    }

    /// A janela trocou antes de a conta ser dita: só a guarda de quem perguntou segura a resposta.
    func testEntradaQueVoltaDepoisDeAJanelaTrocarNaoATrocaDeNovo() async throws {
        await entrada.aceitarSenha(de: "conta-a")
        await entrada.segurarAProxima()
        _ = try await js("\(pedirComSenha).catch(() => {}); return true")
        try await esperarAPrimeira()

        casca.descartarAPagina()
        try await esperar("window.pronto === true")
        try await escreverNumaTela("texto da pessoa")
        let nova = casca.webView
        await entrada.soltar()
        try await Task.sleep(for: .milliseconds(300))

        XCTAssertTrue(casca.webView === nova)
        let escrito = try await js("return document.body.dataset.escrito ?? ''")
        XCTAssertEqual(escrito as? String, "texto da pessoa")
    }

    private func esperarAPrimeira() async throws {
        for _ in 0..<200 {
            if await entrada.segurada { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("a primeira entrada não chegou")
    }

    func testSenhaRecusadaNaoTrocaATelaEContaOPorque() async throws {
        let antiga = casca.webView

        let resposta = try await postar([
            "contract": Ponte.contrato, "type": "entrarComSenha",
            "input": ["email": "pessoa@exemplo.invalid", "senha": "sintetica"],
        ]) as? [String: Any]

        XCTAssertEqual((resposta?["error"] as? [String: Any])?["code"] as? String, "credenciais")
        XCTAssertTrue(casca.webView === antiga)
        XCTAssertTrue(abertos.isEmpty)
    }

    /// A chave colada no app segue para o serviço e nada é aberto fora dele (ADR 0145).
    func testAChaveColadaVaiAoServicoSemAbrirONavegador() async throws {
        let resposta = try await postar([
            "contract": Ponte.contrato, "type": "conectarPorChave",
            "input": [
                "servico": "clickup", "chave": "pk_1_CHAVESINTETICA000",
                "permissoes": ["consultar_tarefas"], "trazer": true,
            ] as [String: Any],
        ]) as? [String: Any]

        XCTAssertEqual((resposta?["data"] as? [String: Any])?["conexao"] as? String, "sintetica")
        let chaves = await servico.chaves
        XCTAssertEqual(chaves, [
            PedidoComChave(
                servico: "clickup", chave: "pk_1_CHAVESINTETICA000",
                permissoes: ["consultar_tarefas"], trazer: true)
        ])
        XCTAssertEqual("\(chaves)", "[conexão por chave]")
        XCTAssertTrue(abertos.isEmpty)
    }

    func testODocumentoDoAceiteAbreNoNavegadorNoEnderecoDoServico() async throws {
        for documento in ["termos", "privacidade"] {
            _ = try await postar(["contract": Ponte.contrato, "type": "abrirDocumento", "document": documento])
        }
        XCTAssertEqual(
            abertos.map(\.absoluteString),
            ["https://servico.exemplo.invalid/termos", "https://servico.exemplo.invalid/privacidade"])
    }

    func testRespostasDaEntradaConferemAConta() async throws {
        for tipo in ["acesso", "entrar", "cancelarEntrada", "abrirAceite", "abrirDriveGoogle", "abrirAgendaGoogle", "abrirCriacaoDeConta", "abrirConfirmacaoDeEmail", "abrirConexoes", "abrirDocumento"] {
            for (antes, depois) in [("conta-a", "conta-b"), ("conta-b", "conta-a"), ("conta-a", "conta-a")] {
                let caso = "\(tipo), \(antes) para \(depois)"
                let janela = try await janelaDe(antes)

                await entrada.conectar(depois)
                let recusa = try await recusaDe(pedidoDaPonte(tipo))

                XCTAssertEqual(recusa, antes == depois ? "aceita" : "janela_descartada", caso)
                XCTAssertEqual(casca.webView === janela, antes == depois, caso)
                if antes == depois {
                    let escrito = try await js("return document.body.dataset.escrito ?? ''")
                    XCTAssertEqual(escrito as? String, "texto de \(antes)", caso)
                }
            }
        }
    }

    /// Dois cliques em "Entrar de novo" com a entrada de outra conta já gravada: uma troca só.
    func testDoisCliquesEmEntrarDeNovoTrocamAJanelaUmaVez() async throws {
        let deA = try await janelaDe("conta-a")
        await entrada.conectar("conta-b")

        _ = try await js("""
            const pedir = () => \(pedidoDaPonte("entrar")).catch(() => {});
            pedir(); pedir(); return true
            """)

        try await esperarNativo { casca.webView !== deA }
        let nova = casca.webView
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertTrue(casca.webView === nova, "a janela nova também foi trocada")
        XCTAssertNil(nova.backForwardList.backItem)
    }

    private func escreverNumaTela(_ texto: String) async throws {
        _ = try await js("history.pushState(null, '', '/tarefas'); document.body.dataset.escrito = '\(texto)'")
    }

    /// Como "Sair desta página": documento novo na janela.
    private func sairDaPagina() async throws {
        _ = try await js("window.velha = true")
        _ = try? await js("location.assign('/')")
        try await esperar("window.velha === undefined && window.pronto === true")
    }

    /// Pelo menu ou gesto do app e pelo histórico da página.
    private func voltarDeTodoJeito() async throws {
        try await Task.sleep(for: .milliseconds(300))
        try await esperar("window.pronto === true")
        casca.webView.goBack()
        try await Task.sleep(for: .milliseconds(300))
        _ = try? await js("history.back()")
        try await Task.sleep(for: .milliseconds(300))
        try await esperar("window.pronto === true")
    }

    private func escrever(_ nome: String, _ texto: String) throws {
        try Data(texto.utf8).write(to: pasta.appendingPathComponent(nome))
    }

    private func js(_ corpo: String) async throws -> Any? {
        try await casca.webView.callAsyncJavaScript(corpo, contentWorld: .page)
    }

    private func postar(_ mensagem: [String: Any]) async throws -> Any? {
        try await casca.webView.callAsyncJavaScript(
            "return await window.webkit.messageHandlers.ponte.postMessage(mensagem)",
            arguments: ["mensagem": mensagem], contentWorld: .page)
    }

    /// A classe com que a promessa foi rejeitada.
    private func recusaDe(_ expressao: String) async throws -> String? {
        try await js("try { await \(expressao); return 'aceita' } catch (e) { return e.message }") as? String
    }

    private func esperar(_ condicao: String, _ caso: String = "") async throws {
        for _ in 0..<200 {
            if (try? await js("return \(condicao)")) as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(25))
        }
        XCTFail("não aconteceu: \(condicao) \(caso)")
    }

    private func esperarNativo(_ condicao: () -> Bool) async throws {
        for _ in 0..<200 where !condicao() { try await Task.sleep(for: .milliseconds(25)) }
        XCTAssertTrue(condicao())
    }
}

actor ServicoFalso: Servico {
    private(set) var consultas: [String] = []
    private(set) var privadas: [String] = []
    private(set) var telas: [Int] = []
    private(set) var parametros: [[String: String]] = []
    private(set) var enviados: [Data] = []
    private(set) var contasPedidas = 0
    private var contaAtual = "conta-de-ensaio"
    private var segurando = false
    private var presos: [CheckedContinuation<Void, Never>] = []
    var emVoo: Int { presos.count }

    func passarASer(_ outra: String) { contaAtual = outra }
    /// Os pedidos feitos enquanto segura só respondem depois de `soltar`.
    func segurar(_ sim: Bool) { segurando = sim }
    func soltar() {
        presos.forEach { $0.resume() }
        presos = []
    }
    private func talvezEsperar() async {
        if segurando { await withCheckedContinuation { presos.append($0) } }
    }

    func conta(tela: Int) async -> RespostaDoServico {
        contasPedidas += 1
        let dita = contaAtual
        await talvezEsperar()
        return RespostaDoServico(.conta(dita))
    }

    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico {
        consultas.append(nome)
        if !parametros.isEmpty { self.parametros.append(parametros) }
        telas.append(tela)
        await talvezEsperar()
        return RespostaDoServico(.dados(Data(#"{"abertas":2}"#.utf8)), hora: "2026-12-26T03:04:05Z")
    }

    func privada(_ nome: String, entrada: Data, tela: Int) async -> RespostaDoServico {
        privadas.append(nome)
        await talvezEsperar()
        return RespostaDoServico(.dados(Data(#"{"data":"resultado-sintetico"}"#.utf8)))
    }

    private(set) var chaves: [PedidoComChave] = []
    func conectarPorChave(_ pedido: PedidoComChave, tela: Int) async -> RespostaDoServico {
        chaves.append(pedido)
        return RespostaDoServico(.dados(Data(#"{"conexao":"sintetica"}"#.utf8)))
    }

    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico {
        enviados.append(operacao)
        await talvezEsperar()
        return RespostaDoServico(.recibo(Data(#"{"result":"applied"}"#.utf8)))
    }
}

actor EntradaFalsa: PortaDeEntrada {
    private(set) var pedidos: [String] = []
    private var conectada: String?

    func conectar(_ conta: String) { conectada = conta }
    func desconectar() { conectada = nil }
    private var contaDaSenha: String?
    /// A próxima senha é aceita, e abre esta conta. Sem isso, é recusada.
    func aceitarSenha(de conta: String) { contaDaSenha = conta }
    private var aSegurar = false
    private var presa: CheckedContinuation<Void, Never>?
    var segurada: Bool { presa != nil }
    /// A próxima entrada com senha só responde quando for solta.
    func segurarAProxima() { aSegurar = true }
    func soltar() {
        presa?.resume()
        presa = nil
    }
    func entrarComSenha(_ pedido: PedidoComSenha) async -> FimDaEntrada {
        pedidos.append("\(pedido)")
        if aSegurar {
            aSegurar = false
            await withCheckedContinuation { presa = $0 }
        }
        guard let contaDaSenha else {
            return .recusa(RecusaDaEntrada(codigo: "credenciais", mensagem: "E-mail ou senha incorretos."))
        }
        conectada = contaDaSenha
        return .acesso(situacao())
    }
    func conta() -> String? { conectada }
    func situacao() -> SituacaoDoAcesso { SituacaoDoAcesso(conectada == nil ? .entrada : .conectado) }
    func entrar() -> SituacaoDoAcesso {
        pedidos.append("entrar")
        return conectada == nil ? SituacaoDoAcesso(.entrando) : situacao()
    }
    func cancelar() -> SituacaoDoAcesso {
        pedidos.append("cancelar")
        return situacao()
    }
    private var saidaNegada = false
    private var servicoResponde = true
    func perderOServico() { servicoResponde = false }
    private var naEspera: (@MainActor @Sendable () -> Void)?
    /// O que acontece na janela enquanto o serviço não responde ao pedido de encerrar.
    func enquantoEncerra(_ fazer: @escaping @MainActor @Sendable () -> Void) { naEspera = fazer }
    func encerrarNoServico() async -> Bool {
        pedidos.append("encerrar")
        await naEspera?()
        return servicoResponde
    }
    func negarSaida() { saidaNegada = true }
    func contaGuardada() -> String? { conectada }
    func sair() throws {
        if saidaNegada { throw CocoaError(.fileWriteNoPermission) }
        pedidos.append("sair")
        conectada = nil
    }
}

private struct CofreSemItens: Cofre {
    func ler(_ nome: String) throws -> Data? { nil }
    func lerPerguntando(_ nome: String) throws -> Data? { nil }
    func guardar(_ dados: Data, em nome: String) throws {}
    func apagar(_ nome: String) throws {}
}

private final class ServicoDoDiagnostico: URLProtocol, @unchecked Sendable {
    struct Aviso: Sendable {
        let caminho: String?
        let metodo: String?
        let campos: [String: String]?
        let prova: String?
    }

    private static let porta = NSLock()
    private nonisolated(unsafe) static var recebido: Aviso?

    static func limpar() { porta.withLock { recebido = nil } }
    static func aviso() -> Aviso? { porta.withLock { recebido } }

    override class func canInit(with request: URLRequest) -> Bool {
        request.url?.host == "diagnostico.exemplo.invalid"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var dados = request.httpBody ?? Data()
        if let fluxo = request.httpBodyStream {
            fluxo.open()
            var pedaco = [UInt8](repeating: 0, count: 512)
            while case let lidos = fluxo.read(&pedaco, maxLength: pedaco.count), lidos > 0 {
                dados.append(contentsOf: pedaco[0..<lidos])
            }
            fluxo.close()
        }
        let campos = (try? JSONSerialization.jsonObject(with: dados)) as? [String: String]
        let aviso = Aviso(
            caminho: request.url?.path, metodo: request.httpMethod, campos: campos,
            prova: request.value(forHTTPHeaderField: "Authorization") ?? request.value(forHTTPHeaderField: "Cookie"))
        Self.porta.withLock { Self.recebido = aviso }
        if let url = request.url, let resposta = HTTPURLResponse(
            url: url, statusCode: 202, httpVersion: nil, headerFields: nil)
        {
            client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
        }
        client?.urlProtocolDidFinishLoading(self)
    }
}
