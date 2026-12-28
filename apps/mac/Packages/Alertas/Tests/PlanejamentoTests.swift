import XCTest

@testable import Alertas

final class PlanejamentoTests: XCTestCase {
    private let agora = Date(timeIntervalSince1970: 1_800_000_000)

    private func aviso(_ numero: Int, tipo: String = "tarefa", titulo: String? = "Entregar relatório") -> AvisoPrevisto {
        AvisoPrevisto(
            id: "aviso-\(numero)", tipo: tipo, item: "item-\(numero)", titulo: titulo,
            devido: agora.addingTimeInterval(TimeInterval(numero * 60)))
    }

    private func alertas(_ previstos: [AvisoPrevisto], conta: String = "conta-a", titulo: Bool = false) -> [Alerta] {
        Planejamento.alertas(de: previstos, conta: conta, mostrarTitulo: titulo, agora: agora)
    }

    func testDeSetentaFicamOsSessentaEQuatroMaisProximos() {
        let todos = (1...70).reversed().map { aviso($0) }
        let pedidos = alertas(todos)
        XCTAssertEqual(pedidos.count, 64)
        XCTAssertEqual(pedidos.first?.item, "item-1")
        XCTAssertEqual(pedidos.last?.item, "item-64")
        // Tocado o primeiro, o próximo entra: é a reposição.
        let depois = Planejamento.alertas(
            de: todos, conta: "conta-a", mostrarTitulo: false, agora: agora.addingTimeInterval(60))
        XCTAssertEqual(depois.last?.item, "item-65")
    }

    func testOQueJaPassouNaoEAgendado() {
        XCTAssertEqual(alertas([aviso(-1), aviso(0)]), [])
    }

    func testOTextoEGenericoEOTituloEUmaEscolha() {
        XCTAssertEqual(alertas([aviso(1)]).first?.texto, "Você tem um aviso")
        XCTAssertEqual(alertas([aviso(1)], titulo: true).first?.texto, "Entregar relatório")
        XCTAssertEqual(alertas([aviso(1, titulo: nil)], titulo: true).first?.texto, "Você tem um aviso")
    }

    func testContaAPagarNuncaDizNomeNemValor() {
        let conta = aviso(1, tipo: "contaapagar", titulo: "Energia R$ 230,00")
        let desconhecido = aviso(2, tipo: "tipofuturo", titulo: "R$ 1,00")
        for pedido in alertas([conta, desconhecido], titulo: true) {
            XCTAssertEqual(pedido.texto, "Você tem um aviso")
        }
    }

    func testOIdentificadorPrendeAContaSemLevarOIdentificadorDela() {
        let a = alertas([aviso(1)], conta: "conta-a")[0]
        let b = alertas([aviso(1)], conta: "conta-b")[0]
        XCTAssertNotEqual(a.identificador, b.identificador)
        XCTAssertFalse(a.identificador.contains("conta-a"))
        XCTAssertTrue(a.identificador.hasSuffix(".aviso-1"))
    }

    func testRecalculaSoOQueMudou() {
        let pedidos = alertas([aviso(1), aviso(2), aviso(3)])
        let pendentes = pedidos.map {
            AlertaPendente(identificador: $0.identificador, assinatura: $0.assinatura, item: $0.item)
        }
        XCTAssertEqual(Planejamento.plano(desejados: pedidos, pendentes: pendentes).agendar, [])
        XCTAssertEqual(Planejamento.plano(desejados: pedidos, pendentes: pendentes).cancelar, [])

        // O 2 foi adiado, o 3 concluído.
        let adiado = AvisoPrevisto(
            id: "aviso-2", tipo: "tarefa", item: "item-2", titulo: nil, devido: agora.addingTimeInterval(900))
        let plano = Planejamento.plano(desejados: alertas([aviso(1), adiado]), pendentes: pendentes)
        XCTAssertEqual(plano.agendar.map(\.item), ["item-2"])
        XCTAssertEqual(plano.cancelar, [pedidos[2].identificador])
    }
}
