import Casca
import ShellKit
import WebKit
import XCTest

/// A casca com um WebKit de verdade, sobre um pacote mínimo feito aqui.
@MainActor
final class CascaTests: XCTestCase {
    private var pasta: URL!
    private var servico: ServicoFalso!
    private var abertos: [URL] = []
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
        abertos = []
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: servico, dados: .nonPersistent(),
            abrirExterno: { [unowned self] in abertos.append($0) })
        casca.abrir()
        try await esperar("window.pronto === true")
    }

    override func tearDown() async throws {
        try FileManager.default.removeItem(at: pasta)
    }

    func testAbreOPacotePeloEsquemaProprio() async throws {
        XCTAssertEqual(casca.webView.url?.absoluteString, "pacote://app/")
        let seguro = try await js("return window.isSecureContext")
        XCTAssertEqual(seguro as? Bool, true)
        let margem = try await js("return getComputedStyle(document.body).marginTop")
        XCTAssertEqual(margem as? String, "7px")
    }

    func testAPaginaDoPacoteFalaPelaPonte() async throws {
        let resposta = try await postar(["contract": Ponte.contrato, "type": "consultar", "name": "tarefasDeHoje"])
        XCTAssertEqual((resposta as? [String: Any])?["ok"] as? Bool, true)
        XCTAssertEqual(((resposta as? [String: Any])?["data"] as? [String: Any])?["abertas"] as? Int, 2)
        XCTAssertEqual((resposta as? [String: Any])?["server_time"] as? String, "2026-12-26T03:04:05Z")
        let consultas = await servico.consultas
        XCTAssertEqual(consultas, ["tarefasDeHoje"])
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

    private func esperar(_ condicao: String) async throws {
        for _ in 0..<200 {
            if (try? await js("return \(condicao)")) as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(25))
        }
        XCTFail("não aconteceu: \(condicao)")
    }

    private func esperarNativo(_ condicao: () -> Bool) async throws {
        for _ in 0..<200 where !condicao() { try await Task.sleep(for: .milliseconds(25)) }
        XCTAssertTrue(condicao())
    }
}

actor ServicoFalso: Servico {
    private(set) var consultas: [String] = []
    private(set) var telas: [Int] = []
    private(set) var parametros: [[String: String]] = []

    func conta(tela: Int) async -> RespostaDoServico { RespostaDoServico(.conta("conta-de-ensaio")) }

    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico {
        consultas.append(nome)
        if !parametros.isEmpty { self.parametros.append(parametros) }
        telas.append(tela)
        return RespostaDoServico(.dados(Data(#"{"abertas":2}"#.utf8)), hora: "2026-12-26T03:04:05Z")
    }

    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico {
        RespostaDoServico(.recibo(Data(#"{"result":"applied"}"#.utf8)))
    }
}
