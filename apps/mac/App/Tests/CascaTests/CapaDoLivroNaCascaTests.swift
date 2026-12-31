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
