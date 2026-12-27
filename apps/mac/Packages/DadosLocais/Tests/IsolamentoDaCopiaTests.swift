import DadosLocais
import Foundation
import XCTest

final class IsolamentoDaCopiaTests: XCTestCase {
    @MainActor
    func testPaginaDaOutraContaNaoMudaCopiaEmNenhumaDirecao() async throws {
        for (titular, outra) in [("conta-a", "conta-b"), ("conta-b", "conta-a")] {
            Servidor.zerar()
            let local = try publicada(titular)
            defer { try? FileManager.default.removeItem(at: local.pasta) }
            let portador = PortadorDeMentira()
            await portador.trocarConta(outra)
            let cliente = try cliente(portador)
            _ = await cliente.conta(tela: 2)
            let preparo = PreparoDaCopia(copia: local.copia) { pedido in
                let pedidoDaOutraConta = PedidoDeCopia(cursor: pedido.cursor, titular: outra)
                Servidor.responder(200, Self.json(
                    pedido: pedidoDaOutraConta.request_id, cursor: "novo", snapshot: false, titulo: outra))
                return await cliente.receberCopia(pedidoDaOutraConta, tela: 2)
            }

            let resultado = try await preparo.sincronizar()
            XCTAssertEqual(resultado, .interrompida(codigo: "sem_sessao"), titular)
            XCTAssertEqual(try preparo.ler()?.estado.cursor, "antigo", titular)
            XCTAssertEqual(try preparo.ler()?.tarefas.map { $0.fields?.title }, [titular], titular)
        }
    }

    @MainActor
    func testExclusaoDaOutraContaNaoApagaCopiaChaveOuPendenciaEmNenhumaDirecao() async throws {
        for (titular, outra) in [("conta-a", "conta-b"), ("conta-b", "conta-a")] {
            Servidor.zerar()
            let local = try publicada(titular)
            defer { try? FileManager.default.removeItem(at: local.pasta) }
            let portador = PortadorDeMentira()
            await portador.trocarConta(outra)
            let cliente = try cliente(portador)
            _ = await cliente.conta(tela: 2)
            let preparo = PreparoDaCopia(copia: local.copia) { pedido in
                Servidor.responder(410, #"{"error":{"code":"conta_excluida"}}"#)
                let pedidoDaOutraConta = PedidoDeCopia(cursor: pedido.cursor, titular: outra)
                return await cliente.receberCopia(pedidoDaOutraConta, tela: 2)
            }

            let resultado = try await preparo.sincronizar()
            XCTAssertEqual(resultado, .interrompida(codigo: "sem_sessao"), titular)
            XCTAssertEqual(try preparo.ler()?.tarefas.count, 1, titular)
            XCTAssertEqual(local.copia.pendenciasGuardadas(), 1, titular)
            XCTAssertNotNil(try local.copia.abrir(), titular)
        }
    }

    func testPedidoAtreladoAContaNaoSaiComCredencialDaOutra() async throws {
        Servidor.zerar()
        let portador = PortadorDeMentira()
        await portador.trocarConta("conta-b")
        let cliente = try cliente(portador)
        let recebimento = await cliente.receberCopia(PedidoDeCopia(cursor: nil, titular: "conta-a"), tela: 2)
        XCTAssertNil(recebimento.titular)
        guard case .falha("sem_sessao") = recebimento.resposta else {
            return XCTFail("O recebimento deveria recusar a conta da credencial")
        }
        XCTAssertTrue(Servidor.pedidos.isEmpty)
    }

    @MainActor
    func testExclusaoQueChegaDepoisDaTrocaNaoApagaACopia() async throws {
        Servidor.zerar()
        let local = try publicada("conta-a")
        defer { try? FileManager.default.removeItem(at: local.pasta) }
        let portador = PortadorDeMentira()
        let cliente = try cliente(portador)
        _ = await cliente.conta(tela: 1)
        let pronta = Servidor.prender(410, #"{"error":{"code":"conta_excluida"}}"#)
        let preparo = PreparoDaCopia(copia: local.copia) { pedido in
            await cliente.receberCopia(pedido, tela: 1)
        }
        let resultado = Task {
            let fim = try await preparo.sincronizar()
            XCTAssertEqual(fim, .interrompida(codigo: "sem_sessao"))
        }
        await pronta.chegou()
        await portador.trocarConta("conta-b")
        _ = await cliente.conta(tela: 2)
        pronta.soltar()

        try await resultado.value
        XCTAssertEqual(try preparo.ler()?.estado.cursor, "antigo")
        XCTAssertEqual(local.copia.pendenciasGuardadas(), 1)
    }

    @MainActor
    func testPaginaEmVooDaContaAnteriorNaoChegaDepoisDaTroca() async throws {
        for (titular, outra) in [("conta-a", "conta-b"), ("conta-b", "conta-a")] {
            Servidor.zerar()
            let local = try publicada(titular)
            defer { try? FileManager.default.removeItem(at: local.pasta) }
            let portador = PortadorDeMentira()
            await portador.trocarConta(titular)
            let cliente = try cliente(portador)
            _ = await cliente.conta(tela: 1)
            let pedido = PedidoDeCopia(cursor: nil, titular: titular)
            let retida = Servidor.prender(200, Self.json(
                pedido: pedido.request_id, cursor: "novo", snapshot: false, titulo: titular))
            let pendente = Task { await cliente.receberCopia(pedido, tela: 1) }
            await retida.chegou()
            await portador.trocarConta(outra)
            _ = await cliente.conta(tela: 2)
            retida.soltar()
            let resultado = await pendente.value
            XCTAssertNil(resultado.titular, titular)
            guard case .falha("sem_sessao") = resultado.resposta else {
                XCTFail("A página antiga chegou depois da troca: \(titular)")
                continue
            }
            let preparo = PreparoDaCopia(copia: local.copia) { _ in
                XCTFail("A leitura não precisa ir à rede")
                return resultado
            }
            XCTAssertEqual(try preparo.ler()?.estado.cursor, "antigo", titular)
            XCTAssertEqual(try preparo.ler()?.tarefas.map { $0.fields?.title }, [titular], titular)
            XCTAssertEqual(local.copia.pendenciasGuardadas(), 1, titular)
        }
    }

    func testConteudoDeOutroTitularERecusadoNaLeitura() throws {
        let local = try publicada("conta-a")
        defer { try? FileManager.default.removeItem(at: local.pasta) }
        let banco = try XCTUnwrap(try local.copia.abrir()).abrirCopia()
        let armazem = ArmazemDaCopia(banco: banco)
        let leitura = try armazem.ler()
        let tarefa = try XCTUnwrap(leitura.tarefas.first)
        let vigente = try XCTUnwrap(leitura.estado.vigente)
        let conteudo = try JSONSerialization.jsonObject(with: JSONEncoder().encode(tarefa))
        let outraConta = try JSONSerialization.data(withJSONObject: ["titular": "conta-b", "conteudo": conteudo])
        try banco.gravar(outraConta, id: "\(vigente.uuidString)/tarefa~\(tarefa.entity_id)")

        let conferida = try armazem.ler()
        XCTAssertFalse(conferida.conferida)
        XCTAssertEqual(conferida.ilegiveis, 1)
        XCTAssertTrue(conferida.tarefas.isEmpty)
    }

    private func cliente(_ portador: PortadorDeMentira) throws -> ClienteDaAPI {
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [Servidor.self]
        return try XCTUnwrap(ClienteDaAPI(
            origem: URL(string: "http://127.0.0.1:3201")!, portador: portador,
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
    }

    private func publicada(_ titular: String) throws -> (pasta: URL, copia: CopiaPorTitular) {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: titular, chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        let geracao = try copia.preparar()
        let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data(
            Self.json(pedido: "teste", cursor: "antigo", snapshot: true, titulo: titular).utf8))
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: titular, depoisDe: 0)
        try geracao.abrirPendencias().gravar(Data("Pendência sintética".utf8), id: "op")
        try copia.publicar(geracao)
        return (pasta, copia)
    }

    private static func json(pedido: String, cursor: String, snapshot: Bool, titulo: String) -> String {
        """
        {"contract":"sync/v1","request_id":"\(pedido)","status":"ok",
         "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":\(snapshot),
         "cursor":"\(cursor)","has_more":false,"changes":[{"type":"tarefa",
         "entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert",
         "fields":{"title":"\(titulo)","description":"","due_on":null,"status":"open","completed_at":null}}]}
        """
    }
}
