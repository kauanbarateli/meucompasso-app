import Foundation
import ShellKit
import XCTest

final class ResumoDaBarraPonteTests: XCTestCase {
    func testRecebeResumoProntoSemCalcular() throws {
        let pedido: [String: Any] = [
            "contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
            "open": 2, "completed": 1, "next": ["start": "15:00", "title": NSNull()],
        ]
        XCTAssertEqual(try Ponte.ler(pedido).get(), .resumoDaBarra(.init(
            titular: "conta-a", abertas: 2, concluidas: 1,
            proximo: .init(inicio: "15:00", titulo: nil))))
    }

    func testAjustesDaCapturaNaoRecebeDados() throws {
        XCTAssertEqual(try Ponte.ler(["contract": Ponte.contrato, "type": "ajustesDaCaptura"]).get(), .ajustesDaCaptura)
        guard case .failure(.campoInvalido) = Ponte.ler([
            "contract": Ponte.contrato, "type": "ajustesDaCaptura", "texto": "sintético"
        ]) else { return XCTFail("Os ajustes não recebem texto.") }
    }

    func testRecebeAHoraDaCopia() throws {
        let pedido: [String: Any] = [
            "contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
            "open": 0, "completed": 0, "next": ["start": "15:00", "title": NSNull(), "copied": "15/03 10:00"],
        ]
        XCTAssertEqual(try Ponte.ler(pedido).get(), .resumoDaBarra(.init(
            titular: "conta-a", abertas: 0, concluidas: 0,
            proximo: .init(inicio: "15:00", titulo: nil, copiado: "15/03 10:00"))))
    }

    func testSemInternetNaoSeConfundeComAgendaVazia() throws {
        let pedido: [String: Any] = ["contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
                                     "open": 1, "completed": 0, "next": "sem_internet"]
        XCTAssertEqual(try Ponte.ler(pedido).get(), .resumoDaBarra(.init(
            titular: "conta-a", abertas: 1, concluidas: 0, proximo: nil, semInternet: true)))
    }

    func testPreservaTarefasEHoraDaCopia() throws {
        let pedido: [String: Any] = [
            "contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
            "open": 1, "completed": 0, "next": ["start": "15:00", "title": NSNull(), "copied": "14:00"],
            "tasks": [["id": "01990000-0000-7000-8000-000000000001", "title": "Sintético"]],
            "copy_next": true, "own_title": "Próprio",
        ]
        guard case .resumoDaBarra(let resumo) = try Ponte.ler(pedido).get() else { return XCTFail("Esperava resumo") }
        XCTAssertEqual(resumo.proximo?.copiado, "14:00")
        XCTAssertEqual(resumo.tarefas.first?.titulo, "Sintético")
        XCTAssertTrue(resumo.proximoDaCopia)
        XCTAssertEqual(resumo.tituloProprio, "Próprio")
    }

    func testPedidoDeAjustesDoWidgetERestrito() throws {
        XCTAssertEqual(try Ponte.ler(["contract": Ponte.contrato, "type": "widget", "action": "situacao"]).get(), .widget(acao: "situacao"))
        guard case .failure(.campoInvalido) = Ponte.ler([
            "contract": Ponte.contrato, "type": "widget", "action": "situacao", "texto": "Sintético"
        ]) else { return XCTFail("Não se aceita conteúdo em ajustes.") }
    }

    func testRecusaBooleanoContagemNegativaEDadosExtras() {
        let base: [String: Any] = [
            "contract": Ponte.contrato, "type": "resumoDaBarra", "account": "conta-a",
            "open": 2, "completed": 1, "next": NSNull(),
        ]
        for alteracao in [["open": true] as [String: Any], ["completed": -1], ["email": "sintetico"]] {
            let pedido = base.merging(alteracao) { _, novo in novo }
            guard case .failure(.campoInvalido) = Ponte.ler(pedido) else {
                return XCTFail("O pedido inválido passou.")
            }
        }
    }
}
