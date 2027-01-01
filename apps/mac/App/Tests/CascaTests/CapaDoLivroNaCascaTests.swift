import Acesso
@testable import Casca
import DadosLocais
import Foundation
import ShellKit
import WebKit
import XCTest

/// Uma imagem de verdade, de 2 por 3 pontos.
private let imagem = Data(
    base64Encoded:
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGNocFAAIgYUCgA5dQVB6juf/wAAAABJRU5ErkJggg==")!

/// A capa escolhida na janela de verdade: a página pede pelo endereço que o serviço deu, sob a
/// política de conteúdo do pacote (ADR 0147).
@MainActor
final class CapaDoLivroNaCascaTests: XCTestCase {
    private var pasta: URL!
    private var servico: ServicoDasCapas!
    private var casca: Casca!

    override func setUp() async throws {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(
            at: pasta.appendingPathComponent("assets"), withIntermediateDirectories: true)
        try Data(
            """
            <!doctype html><html><head><meta charset="utf-8"><title>Ensaio</title>
            <script type="module" crossorigin src="/assets/app.js"></script>
            </head><body></body></html>
            """.utf8
        ).write(to: pasta.appendingPathComponent("index.html"))
        try Data(
            """
            window.bloqueios = [];
            document.addEventListener('securitypolicyviolation', (e) => bloqueios.push(e.effectiveDirective));
            window.pronto = true;
            """.utf8
        ).write(to: pasta.appendingPathComponent("assets/app.js"))
        servico = ServicoDasCapas()
        try await abrir(servico)
    }

    override func tearDown() async throws {
        try FileManager.default.removeItem(at: pasta)
    }

    private func abrir(_ servico: any Servico, copia: (any CopiaNaCasca)? = nil) async throws {
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: servico, entrada: EntradaFalsa(),
            dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
        casca.abrir()
        try await esperar("window.pronto === true")
    }

    func testOPacoteDizQueACapaRealEstaDisponivel() async throws {
        let dito = try await js(
            """
            const d = Object.getOwnPropertyDescriptor(globalThis, '__capaRealNoMac');
            return d && d.value === true && !d.writable && !d.configurable
            """)
        XCTAssertEqual(dito as? Bool, true)
    }

    func testCapaDisponivelApareceNaPagina() async throws {
        await servico.responderCom(.imagem(imagem, tipo: "image/png"))

        let medidas = try await carregar("/api/v1/capas/240727")

        XCTAssertEqual(medidas, "2x3")
        let pedidas = await servico.pedidas
        XCTAssertEqual(pedidas, [PedidaDeCapa(numero: 240_727, tela: casca.tela)])
        let bloqueios = try await js("return bloqueios.filter((um) => um === 'img-src').length")
        XCTAssertEqual(bloqueios as? Int, 0)
    }

    /// Sem capa, sem sessão e sem serviço: a imagem falha, e a tela fica com a ilustrada.
    func testSemImagemAFalhaChegaNaPagina() async throws {
        for (numero, status) in [(11, 404), (12, 401), (13, 503)] {
            await servico.responderCom(.semImagem(status: status))
            let medidas = try await carregar("/api/v1/capas/\(numero)")
            XCTAssertEqual(medidas, "falhou", "\(status)")
        }
        let pedidas = await servico.pedidas
        XCTAssertEqual(pedidas.map(\.numero), [11, 12, 13])
    }

    func testIdentificadorInvalidoNaoChegaAoServico() async throws {
        await servico.responderCom(.imagem(imagem, tipo: "image/png"))
        for endereco in [
            "/api/v1/capas/", "/api/v1/capas/0", "/api/v1/capas/07", "/api/v1/capas/2147483648",
            "/api/v1/capas/7/x", "/api/v1/capas/7?u=https://exemplo.invalid/x", "/api/v1/outra",
        ] {
            let medidas = try await carregar(endereco)
            XCTAssertEqual(medidas, "falhou", endereco)
        }
        let pedidas = await servico.pedidas
        XCTAssertEqual(pedidas, [])
    }

    /// A resposta que chega depois de a página sair não pode ir para uma tarefa parada do WebKit.
    func testACapaDeUmaPaginaDescartadaNaoDerrubaOApp() async throws {
        await servico.responderCom(.imagem(imagem, tipo: "image/png"))
        for descartar in [false, true] {
            await servico.segurar(true)
            _ = try await js("window.velha = true; const i = new Image(); i.src = '/api/v1/capas/5'; document.body.append(i)")
            try await esperarPedidos(presos: 1)
            if descartar {
                casca.descartarAPagina()
            } else {
                _ = try? await js("location.assign('/')")
            }
            try await esperar("window.velha === undefined && window.pronto === true")
            await servico.segurar(false)
            await servico.soltar()
            try await Task.sleep(for: .milliseconds(300))
            try await esperar("window.pronto === true")
        }
        let medidas = try await carregar("/api/v1/capas/6")
        XCTAssertEqual(medidas, "2x3")
    }

    /// Do pedido da página até o serviço, passando pela cópia local como no app instalado.
    func testACapaAtravessaACopiaLocalAteOServico() async throws {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServicoComCapa.self]
        let cliente = try XCTUnwrap(
            ClienteDaAPI(
                configuracao: ConfiguracaoDoServico(
                    endereco: try XCTUnwrap(URL(string: "https://capas.exemplo.invalid")),
                    email: "conta@exemplo.invalid", senha: "ensaio-sintetico"),
                versoes: VersoesDoApp(app: "1.0.0", contrato: 1), sessao: sessao))
        let copia = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: CofreVazio(), nomes: { [] })
        try await abrir(copia, copia: copia)

        let medidas = try await carregar("/api/v1/capas/9")

        XCTAssertEqual(medidas, "2x3")
    }

    /// `LxA` da imagem carregada, ou `falhou`.
    private func carregar(_ endereco: String) async throws -> String? {
        try await casca.webView.callAsyncJavaScript(
            """
            return await new Promise((dizer) => {
              const imagem = new Image();
              imagem.onload = () => dizer(`${imagem.naturalWidth}x${imagem.naturalHeight}`);
              imagem.onerror = () => dizer('falhou');
              imagem.src = endereco;
              document.body.append(imagem);
            })
            """,
            arguments: ["endereco": endereco], contentWorld: .page) as? String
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

    private func esperarPedidos(presos: Int) async throws {
        for _ in 0..<200 {
            if await servico.presos == presos { return }
            try await Task.sleep(for: .milliseconds(25))
        }
        XCTFail("o pedido da capa não chegou")
    }
}

private struct PedidaDeCapa: Equatable {
    let numero: Int
    let tela: Int
}

private actor ServicoDasCapas: Servico {
    private(set) var pedidas: [PedidaDeCapa] = []
    private var dita = CapaDoServico.semImagem(status: 404)
    private var segurando = false
    private var esperando: [CheckedContinuation<Void, Never>] = []
    var presos: Int { esperando.count }

    func responderCom(_ capa: CapaDoServico) { dita = capa }
    func segurar(_ sim: Bool) { segurando = sim }
    func soltar() {
        esperando.forEach { $0.resume() }
        esperando = []
    }

    func capa(_ numero: Int, tela: Int) async -> CapaDoServico {
        pedidas.append(PedidaDeCapa(numero: numero, tela: tela))
        let resposta = dita
        if segurando { await withCheckedContinuation { esperando.append($0) } }
        return resposta
    }

    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico {
        RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "Ensaio."))
    }
    func conta(tela: Int) async -> RespostaDoServico { RespostaDoServico(.conta("conta-de-ensaio")) }
    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico {
        RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "Ensaio."))
    }
}

private struct CofreVazio: Cofre {
    func ler(_ nome: String) throws -> Data? { nil }
    func lerPerguntando(_ nome: String) throws -> Data? { nil }
    func guardar(_ dados: Data, em nome: String) throws {}
    func apagar(_ nome: String) throws {}
}

private final class ServicoComCapa: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "capas.exemplo.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let eACapa = request.url?.path == "/api/v1/capas/9"
        guard let url = request.url, let resposta = HTTPURLResponse(
            url: url, statusCode: eACapa ? 200 : 404, httpVersion: nil,
            headerFields: ["Content-Type": "image/png"])
        else { return }
        client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
        if eACapa { client?.urlProtocol(self, didLoad: imagem) }
        client?.urlProtocolDidFinishLoading(self)
    }
}
