import Acesso
@testable import Casca
import DadosLocais
import Foundation
import ShellKit
import XCTest

final class CopiaNoMacTests: XCTestCase {
    @MainActor
    func testRecusaSoDaCargaProtegeACopiaMesmoAposQuedaEReabertura() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let cofre = CofreSinteticoDaCopia()
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServidorDaRecusaDaCopia.self]
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"))
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        let titular = "conta-a"
        let tela = 1
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: titular,
            chaves: ChavesDaCopia(ler: cofre.ler, abrir: cofre.lerPerguntando, guardar: cofre.guardar,
                                  apagar: cofre.apagar, nomes: cofre.nomes))
        let geracao = try copia.preparar()
        let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
             "epoch":"epoca","snapshot":true,"cursor":"diario","has_more":false,"changes":[]}
            """.utf8))
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: titular, depoisDe: 0)
        try copia.publicar(geracao)

        for codigo in ["aceite_pendente", "conta_suspensa", "app_desatualizado", "sem_sessao"] {
            ServidorDaRecusaDaCopia.ajustar(codigo)
            let mac = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes)
            _ = await mac.conta(tela: tela)
            mac.contaMudou(de: nil, para: titular)

            // Nenhuma consulta da tela viu a recusa. Só a carga em segundo plano fala com o serviço.
            var reconhecida = false
            for _ in 0..<80 {
                if case .falha(let recebida, _) = mac.situacao(tela: tela).resultado,
                   recebida == codigo { reconhecida = true; break }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertTrue(reconhecida, codigo)
            ServidorDaRecusaDaCopia.ajustar("sem_internet")
            let semRede = await mac.consultar("tarefasDeHoje", parametros: [:], tela: tela)
            guard case .falha(let naQueda, _) = semRede.resultado else {
                return XCTFail("A queda precisa conservar a recusa")
            }
            XCTAssertEqual(naQueda, codigo)
            mac.contaMudou(de: titular, para: nil)

            let reaberto = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes)
            _ = await reaberto.conta(tela: tela)
            reaberto.contaMudou(de: nil, para: titular)
            let bloqueada = await reaberto.responder(.motor(.ler(depois: nil, revisao: nil)), tela: tela)
            guard case .falha(let naAbertura, _) = bloqueada.resultado else {
                return XCTFail("A cópia persistida não pode abrir por baixo da recusa")
            }
            XCTAssertEqual(naAbertura, codigo)

            ServidorDaRecusaDaCopia.ajustar("ok")
            let confirmou = await reaberto.consultar("tarefasDeHoje", parametros: [:], tela: tela)
            guard case .dados = confirmou.resultado else { return XCTFail("O serviço respondeu") }
            let liberada = await reaberto.responder(.motor(.ler(depois: nil, revisao: nil)), tela: tela)
            guard case .dados = liberada.resultado else { return XCTFail("O serviço liberou a cópia") }
            reaberto.contaMudou(de: titular, para: nil)
        }
    }
}

private final class CofreSinteticoDaCopia: Cofre, @unchecked Sendable {
    private let trava = NSLock()
    private var itens: [String: Data] = [:]

    func ler(_ nome: String) throws -> Data? { trava.withLock { itens[nome] } }
    func lerPerguntando(_ nome: String) throws -> Data? { try ler(nome) }
    func guardar(_ dados: Data, em nome: String) { trava.withLock { itens[nome] = dados } }
    func apagar(_ nome: String) { _ = trava.withLock { itens.removeValue(forKey: nome) } }
    func nomes() -> [String] { trava.withLock { Array(itens.keys) } }
}

private final class ServidorDaRecusaDaCopia: URLProtocol, @unchecked Sendable {
    private static let trava = NSLock()
    private nonisolated(unsafe) static var codigo = "ok"

    static func ajustar(_ valor: String) { trava.withLock { codigo = valor } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let codigo = Self.trava.withLock { Self.codigo }
        let caminho = url.path
        if codigo == "sem_internet", caminho != "/api/entrar" {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let status: Int
        let texto: String
        if caminho == "/api/entrar" {
            status = 200
            texto = #"{"data":{"ok":true,"conta":"conta-a"}}"#
        } else if caminho == "/api/v1/sync/recebimento" && codigo != "ok" {
            status = codigo == "app_desatualizado" ? 426 : 403
            texto = #"{"error":{"code":"\#(codigo)","message":"Resposta sintética"}}"#
        } else {
            status = 200
            texto = #"{"data":{"abertas":0,"concluidas":0,"fuso":"America/Sao_Paulo","hoje":"2026-12-26","tarefas":[]}}"#
        }
        guard let resposta = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: [:])
        else { return }
        client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(texto.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
