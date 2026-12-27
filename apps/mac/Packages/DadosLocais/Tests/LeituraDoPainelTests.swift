@testable import DadosLocais
import Foundation
import XCTest

final class LeituraDoPainelTests: XCTestCase {
    func testPaginaUmaLeituraDeMilTarefasEConservaOCorteQuandoOCursorAvanca() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let copia = try montar(pasta)
        let geracao = try copia.preparar()
        let armazem = ArmazemDaCopia(banco: try geracao.abrirCopia())
        try armazem.gravar(pagina(1...1_000, cursor: "a"), titular: "conta-a", depoisDe: 0)
        try copia.publicar(geracao)

        let leitura = try LeituraDoPainel(geracao: geracao, fuso: "America/Sao_Paulo")
        var posicao: Int? = 0
        var ids: [String] = []
        var paginas = 0
        while let inicio = posicao {
            let dados = try leitura.pagina(inicio)
            XCTAssertLessThanOrEqual(dados.count, 700 * 1024)
            let lida = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
            XCTAssertEqual(lida["leitura"] as? String, leitura.id.uuidString.lowercased())
            XCTAssertEqual(lida["hora"] as? String, leitura.hora)
            let tarefas = try XCTUnwrap(lida["tarefas"] as? [[String: Any]])
            ids += tarefas.compactMap { $0["id"] as? String }
            posicao = lida["proxima"] as? Int
            paginas += 1
            if paginas == 1 {
                try armazem.gravar(pagina(1_001...1_001, cursor: "b", snapshot: false),
                                   titular: "conta-a", depoisDe: 1)
            }
        }
        XCTAssertEqual(Set(ids).count, 1_000)
        XCTAssertFalse(ids.contains(id(1_001)))
        XCTAssertGreaterThan(paginas, 1)
    }

    @MainActor
    func testPastaPublicadaQueSumiuRefazAPrimeiraCarga() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let copia = try montar(pasta)
        let final = try pagina(1...2, cursor: "a")
        let diario = try pagina(1...2, cursor: "a", snapshot: false)
        let preparo = PreparoDaCopia(copia: copia) { pedido in
            pedido.respostaSintetica(.pagina(pedido.cursor == nil ? final : diario))
        }
        let antes = try await preparo.sincronizar()
        XCTAssertEqual(antes, .pronta)
        let raiz = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("conta-a"))
        let nome = try String(contentsOf: raiz.appendingPathComponent("atual"), encoding: .utf8)
        try FileManager.default.removeItem(at: raiz.appendingPathComponent(nome))
        XCTAssertTrue(try copia.perdeuCopiaPublicada())
        let depois = try await preparo.sincronizar()
        XCTAssertEqual(depois, .pronta)
        XCTAssertFalse(try copia.perdeuCopiaPublicada())
        XCTAssertEqual(try preparo.ler()?.tarefas.count, 2)
    }

    private func montar(_ pasta: URL) throws -> CopiaPorTitular {
        var itens: [String: Data] = [:]
        return try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
    }

    private func id(_ numero: Int) -> String {
        "01990000-0000-7000-8000-" + String(format: "%012d", numero)
    }

    private func pagina(_ faixa: ClosedRange<Int>, cursor: String, snapshot: Bool = true) throws -> PaginaDaCopia {
        let linhas: [[String: Any]] = faixa.map { numero in
            ["type": "tarefa", "entity_id": id(numero), "version": 1, "operation": "upsert",
             "fields": ["title": "Tarefa sintética", "description": String(repeating: "x", count: 1_500),
                        "due_on": NSNull(), "status": "open", "completed_at": NSNull()]]
        }
        let pagina: [String: Any] = [
            "contract": "sync/v1", "request_id": "teste", "status": "ok",
            "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": snapshot,
            "cursor": cursor, "has_more": false, "changes": linhas,
        ]
        return try JSONDecoder().decode(PaginaDaCopia.self, from: JSONSerialization.data(withJSONObject: pagina))
    }
}
