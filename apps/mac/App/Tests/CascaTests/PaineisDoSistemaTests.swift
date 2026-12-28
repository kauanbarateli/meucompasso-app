import AppKit
@testable import Casca
import Foundation
import ShellKit
import UniformTypeIdentifiers
import WebKit
import XCTest

/// Os botões que a janela do app só atende porque alguém implementou. WebKit de verdade, painéis
/// trocados, arquivos sintéticos.
@MainActor
final class PaineisDoSistemaTests: XCTestCase {
    private var pasta: URL!
    private var casca: Casca!
    private var abertos: [URL] = []

    override func setUp() async throws {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(
            at: pasta.appendingPathComponent("assets"), withIntermediateDirectories: true)
        try escrever(
            "index.html",
            """
            <!doctype html><html><head><meta charset="utf-8"><title>Ensaio</title>
            <script type="module" crossorigin src="/assets/app.js"></script></head><body>
            <input id="extrato" type="file" accept=".csv,.ofx,text/csv,application/x-ofx">
            <input id="varios" type="file" multiple>
            <a id="aceite" href="/aceite" target="_blank" rel="noopener noreferrer">aceitar</a>
            <a id="termos" href="/termos" target="_blank" rel="noopener noreferrer">termos</a>
            </body></html>
            """)
        // Imprimir e guardar como o Cofre faz: a marca sai assim que `print` volta, e o endereço
        // do arquivo é solto um segundo depois do clique.
        try escrever(
            "assets/app.js",
            """
            window.imprimirComoOCofre = () => {
              document.documentElement.setAttribute('data-imprimir-cofre', '');
              try { window.print(); } finally { document.documentElement.removeAttribute('data-imprimir-cofre'); }
            };
            window.guardarComoOCofre = () => {
              const endereco = URL.createObjectURL(new Blob(['chave sintetica\\n'], { type: 'text/plain' }));
              const link = document.createElement('a');
              link.href = endereco;
              link.download = 'chave-do-cofre.txt';
              link.click();
              setTimeout(() => URL.revokeObjectURL(endereco), 1000);
            };
            window.pronto = true;
            """)
        abertos = []
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: ServicoFalso(), entrada: EntradaFalsa(),
            aceite: URL(string: "https://servico.exemplo.invalid/aceite"), dados: .nonPersistent(),
            abrirExterno: { [unowned self] in abertos.append($0) })
        casca.abrir()
        try await esperar("window.pronto === true")
    }

    override func tearDown() async throws {
        try FileManager.default.removeItem(at: pasta)
    }

    func testCampoDeArquivoAbreOPainelComOAceiteDaTelaEEntregaOArquivo() async throws {
        try escrever("extrato-sintetico.csv", "dia;descricao;valor\n01/02/2026;Compra sintetica;-10,00\n")
        let arquivo = pasta.appendingPathComponent("extrato-sintetico.csv")
        var pedidos: [PaineisDoSistema.PedidoDeArquivo] = []
        casca.paineis.escolherArquivos = { pedido, _ in
            pedidos.append(pedido)
            return [arquivo]
        }
        _ = try await js("document.getElementById('extrato').click()")
        try await esperar("document.getElementById('extrato').files.length === 1")
        let lido = try await js("return await document.getElementById('extrato').files[0].text()") as? String
        XCTAssertEqual(lido, try String(contentsOf: arquivo, encoding: .utf8))
        XCTAssertEqual(pedidos.map(\.varios), [false])
        XCTAssertTrue(pedidos.first?.tipos.contains(.commaSeparatedText) == true)
    }

    func testCampoComVariosPedeVariosESemAceiteNaoRestringe() async throws {
        var pedidos: [PaineisDoSistema.PedidoDeArquivo] = []
        casca.paineis.escolherArquivos = { pedido, _ in
            pedidos.append(pedido)
            return nil
        }
        _ = try await js("document.getElementById('varios').click()")
        try await esperarNativo { !pedidos.isEmpty }
        XCTAssertEqual(pedidos, [PaineisDoSistema.PedidoDeArquivo(varios: true, tipos: [])])
    }

    func testContaTrocadaComOPainelAbertoNaoEntregaOArquivo() async throws {
        try escrever("outro.csv", "sintetico")
        let arquivo = pasta.appendingPathComponent("outro.csv")
        var respondeu = false
        casca.paineis.escolherArquivos = { [unowned self] _, _ in
            casca.conta = "conta-nova-sintetica"
            respondeu = true
            return [arquivo]
        }
        _ = try await js("document.getElementById('extrato').click()")
        try await esperarNativo { respondeu }
        try await Task.sleep(for: .milliseconds(300))
        let quantos = try await js("return document.getElementById('extrato').files.length") as? Int
        XCTAssertEqual(quantos, 0)
    }

    func testOAceiteViraTipoDoSistemaEOQueNaoSeConheceLiberaAEscolha() {
        XCTAssertEqual(PaineisDoSistema.tipos(""), [])
        XCTAssertEqual(PaineisDoSistema.tipos("image/jpeg,image/png"), [.jpeg, .png])
        XCTAssertTrue(PaineisDoSistema.tipos(".csv, text/csv").contains(.commaSeparatedText))
        XCTAssertEqual(PaineisDoSistema.tipos("video/*,.csv"), [])
    }

    func testImprimirMantemAMarcaDaTelaEnquantoOPainelEstaAberto() async throws {
        var marcaNoPainel: Bool?
        casca.paineis.imprimir = { pagina, _ in
            marcaNoPainel = (try? await pagina.callAsyncJavaScript(
                "return document.documentElement.hasAttribute('data-imprimir-cofre')",
                contentWorld: .page)) as? Bool
        }
        _ = try await js("window.imprimirComoOCofre()")
        try await esperarNativo { marcaNoPainel != nil }
        XCTAssertEqual(marcaNoPainel, true)
        try await esperar("!document.documentElement.hasAttribute('data-imprimir-cofre')")
    }

    func testGuardarOArquivoDaPaginaPerguntaOndeEGravaNoLugarEscolhido() async throws {
        let destino = pasta.appendingPathComponent("guardado.txt")
        try escrever("guardado.txt", "antigo")
        var nomes: [String] = []
        casca.paineis.escolherDestino = { nome, _ in
            nomes.append(nome)
            // Mais que o segundo em que a tela solta o endereço.
            try? await Task.sleep(for: .milliseconds(1500))
            return destino
        }
        _ = try await js("window.guardarComoOCofre()")
        try await esperarNativo { (try? String(contentsOf: destino, encoding: .utf8)) == "chave sintetica\n" }
        XCTAssertEqual(nomes, ["chave-do-cofre.txt"])
        XCTAssertEqual(casca.webView.url?.absoluteString, "pacote://app/")
    }

    func testOAceiteDosTextosAbreNoNavegadorEOutroEnderecoDoPacoteNaoAbre() async throws {
        _ = try await js("document.getElementById('aceite').click()")
        try await esperarNativo { self.abertos.count == 1 }
        _ = try await js("document.getElementById('termos').click()")
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(abertos.map(\.absoluteString), ["https://servico.exemplo.invalid/aceite"])
        XCTAssertEqual(casca.webView.url?.absoluteString, "pacote://app/")
    }

    func testAPaginaDoPacoteTemAAreaDeTransferenciaQueAsTelasUsam() async throws {
        let tem = try await js(
            "return window.isSecureContext && typeof navigator.clipboard?.writeText === 'function'") as? Bool
        XCTAssertEqual(tem, true)
    }

    // MARK: - Apoio

    private func escrever(_ nome: String, _ texto: String) throws {
        try Data(texto.utf8).write(to: pasta.appendingPathComponent(nome))
    }

    private func js(_ corpo: String) async throws -> Any? {
        try await casca.webView.callAsyncJavaScript(corpo, contentWorld: .page)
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
