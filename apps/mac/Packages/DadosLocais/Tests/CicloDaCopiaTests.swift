@testable import DadosLocais
import Foundation
import XCTest

final class CicloDaCopiaTests: XCTestCase {
    @MainActor
    func testExportaATarefaDaContaEExcluiSomenteAContaQueOServicoConfirmou() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        var contaABloqueada = false
        let chaves = ChavesDaCopia(
            ler: {
                if contaABloqueada && $0.hasPrefix("conta-a.") { throw FalhaDeEnsaio.chaveiro }
                return itens[$0]
            },
            abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) })
        let a = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        let b = try CopiaPorTitular(pasta: pasta, titular: "conta-b", chaves: chaves)
        try semear(a, titulo: "Título da conta A")
        try semear(b, titulo: "Título da conta B")

        let exportado = try a.exportar()
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: exportado) as? [String: Any])
        let tarefas = try XCTUnwrap(objeto["tasks"] as? [[String: Any]])
        XCTAssertEqual(tarefas.count, 1)
        XCTAssertEqual(tarefas.first?["title"] as? String, "Título da conta A")
        XCTAssertEqual(objeto["pending_count"] as? Int, 1)
        XCTAssertEqual(Set(objeto.keys), ["tasks", "last_updated_at", "pending_count"])
        let texto = String(decoding: exportado, as: UTF8.self)
        XCTAssertFalse(texto.contains("Título da conta B"))
        XCTAssertFalse(texto.contains("cursor-reservado"))
        XCTAssertFalse(texto.contains("conteúdo da fila"))

        let suspensa = PreparoDaCopia(copia: a) { $0.respostaSintetica(.falha(codigo: "conta_suspensa")) }
        let pausou = try await suspensa.sincronizar()
        XCTAssertEqual(pausou, .interrompida(codigo: "conta_suspensa"))
        XCTAssertNotNil(try a.abrir())
        XCTAssertEqual(a.pendenciasGuardadas(), 1)

        contaABloqueada = true
        let excluida = PreparoDaCopia(copia: a) { $0.respostaSintetica(.falha(codigo: "conta_excluida")) }
        let apagou = try await excluida.sincronizar()
        XCTAssertEqual(apagou, .interrompida(codigo: "conta_excluida"))
        XCTAssertNil(try a.abrir())
        XCTAssertEqual(a.pendenciasGuardadas(), 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("conta-a")).path))
        XCTAssertFalse(itens.keys.contains { $0.hasPrefix("conta-a.") })
        XCTAssertNotNil(try b.abrir())
        XCTAssertEqual(b.pendenciasGuardadas(), 1)
    }

    private enum FalhaDeEnsaio: Error { case chaveiro }

    func testExclusaoInterrompidaNaoReabreAContaEContinuaNaProximaTentativa() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        var bloquear = false
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: {
                if bloquear { throw FalhaDeEnsaio.chaveiro }
                itens.removeValue(forKey: $0)
            }, nomes: { Array(itens.keys) })
        let a = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        try semear(a, titulo: "Título da conta A")

        bloquear = true
        XCTAssertThrowsError(try a.excluirConfirmada())
        XCTAssertThrowsError(try a.exportar())
        XCTAssertFalse(itens.isEmpty)

        bloquear = false
        try a.excluirConfirmada()
        XCTAssertTrue(itens.isEmpty)
        XCTAssertNil(try a.abrir())
    }

    private func semear(_ copia: CopiaPorTitular, titulo: String) throws {
        let geracao = try copia.preparar()
        let armazem = try ArmazemDaCopia(banco: geracao.abrirCopia())
        let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"pedido","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
            "epoch":"epoca","snapshot":true,"cursor":"cursor-reservado","has_more":false,
            "changes":[{"type":"tarefa","entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert",
              "fields":{"title":"\(titulo)","description":"","due_on":null,"status":"open","completed_at":null}}]}
            """.utf8))
        try armazem.gravar(pagina, titular: copia.titular, depoisDe: 0)
        try geracao.abrirPendencias().gravar(Data("conteúdo da fila".utf8), id: "pendencia")
        try copia.publicar(geracao)
    }
}
