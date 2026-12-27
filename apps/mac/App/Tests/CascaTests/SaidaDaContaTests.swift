import AppKit
import ShellKit
import XCTest

@testable import Casca

/// A cópia de uma conta, sem disco nem Chaveiro: o que interessa é o que a saída manda fazer.
@MainActor
private final class CopiaDeMentira: CopiaNaCasca {
    var pendentes: Int? = 2
    private(set) var apagadas: [String] = []

    func contaMudou(de anterior: String?, para nova: String?) {}
    func situacao(tela: Int) -> RespostaDoServico { RespostaDoServico(.dados(Data("{}".utf8))) }
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico {
        situacao(tela: tela)
    }
    func pendencias(de titular: String) -> Int? { pendentes }
    func apagar(de titular: String) async throws { apagadas.append(titular) }
}

@MainActor
final class SaidaDaContaTests: XCTestCase {
    private func montar() async -> (Casca, CopiaDeMentira, EntradaFalsa) {
        let copia = CopiaDeMentira()
        let entrada = EntradaFalsa()
        await entrada.conectar("conta-a")
        let casca = Casca(
            pacote: Pacote(raiz: URL(fileURLWithPath: NSTemporaryDirectory())), servico: ServicoFalso(),
            entrada: entrada, dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
        return (casca, copia, entrada)
    }

    private func dados(_ resposta: RespostaDoServico) throws -> NSDictionary {
        guard case .dados(let dados) = resposta.resultado else {
            XCTFail("sem dados: \(resposta.resultado)")
            return [:]
        }
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: dados) as? NSDictionary)
    }

    func testDizQuantasMudancasFaltamEnviar() async throws {
        let (casca, _, _) = await montar()
        let situacao = try dados(await casca.atenderASaida(.situacao))
        XCTAssertEqual(situacao, ["pendencias": 2, "saiu": false])
    }

    func testNaoDescartaOQueAPessoaNaoViu() async throws {
        let (casca, copia, entrada) = await montar()
        for vistas in [0, 1] {
            let resposta = try dados(await casca.atenderASaida(.sair(vistas: vistas)))
            XCTAssertEqual(resposta, ["pendencias": 2, "saiu": false])
        }
        // Visto um número, a contagem que some também não autoriza.
        copia.pendentes = nil
        _ = await casca.atenderASaida(.sair(vistas: 2))
        XCTAssertEqual(copia.apagadas, [])
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, [])
    }

    func testSairApagaOAcessoEACopiaDaConta() async throws {
        let (casca, copia, entrada) = await montar()
        let resposta = try dados(await casca.atenderASaida(.sair(vistas: 2)))
        XCTAssertEqual(resposta, ["pendencias": 0, "saiu": true])
        XCTAssertEqual(copia.apagadas, ["conta-a"])
        let pedidos = await entrada.pedidos
        XCTAssertEqual(pedidos, ["sair"])
    }

    func testSemAPaginaQuemConfirmaEOMacEContinuarNaoApaga() async throws {
        let (casca, copia, _) = await montar()
        var perguntadas: [Int?] = []
        casca.confirmarSaida = { pendencias, _ in
            perguntadas.append(pendencias)
            return false
        }
        await casca.confirmarSaidaNoMac()
        XCTAssertEqual(perguntadas, [2])
        XCTAssertEqual(copia.apagadas, [])
    }
}
