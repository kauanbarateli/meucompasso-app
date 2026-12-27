import CryptoKit
@testable import DadosLocais
import Foundation
import XCTest

final class RetomadaDaCargaTests: XCTestCase {
    private static let antiga = "01990000-0000-7000-8000-000000000011"
    private static let primeira = "01990000-0000-7000-8000-000000000012"
    private static let segunda = "01990000-0000-7000-8000-000000000013"
    private static let pendencia = Data("Pendência sintética".utf8)

    @MainActor
    func testReabreCargaDanificadaComOuSemCopiaAntiga() async throws {
        for publicada in [false, true] {
            let dados = try montar(publicada: publicada)
            defer { try? FileManager.default.removeItem(at: dados.pasta) }
            let parcial = try Self.pagina(id: Self.primeira, cursor: "parcial", mais: true)
            if publicada { try dados.armazem.reiniciarCarga(depoisDe: 1) }
            _ = try dados.armazem.gravar(parcial, titular: "a", depoisDe: dados.armazem.marcos().paginas)
            try Self.danificarParcial(dados.geracao.abrirCopia())

            let ultima = try Self.pagina(id: Self.segunda, cursor: "final", mais: false)
            let diario = try Self.pagina(id: Self.segunda, cursor: "final", mais: false, snapshot: false)
            var pedidos: [String?] = []
            var esperas: [Duration] = []
            let preparo = PreparoDaCopia(copia: dados.copia, esperar: { esperas.append($0) }) { pedido in
                pedidos.append(pedido.cursor)
                switch pedido.cursor {
                case nil: return pedido.respostaSintetica(.pagina(parcial))
                case "parcial": return pedido.respostaSintetica(.pagina(ultima))
                default: return pedido.respostaSintetica(.pagina(diario))
                }
            }
            let resultado = try await preparo.sincronizar()
            XCTAssertEqual(resultado, .pronta)
            XCTAssertEqual(pedidos, [nil, "parcial"])
            let retomada = try await preparo.sincronizar()
            XCTAssertEqual(retomada, .pronta)
            XCTAssertEqual(pedidos, [nil, "parcial", "final"])
            XCTAssertEqual(esperas, [.milliseconds(100)])
            XCTAssertEqual(try preparo.ler()?.tarefas.map(\.entity_id).sorted(), [Self.primeira, Self.segunda])
            XCTAssertEqual(try dados.geracao.abrirPendencias().ler().registros.first?.dados, Self.pendencia)
        }
    }

    @MainActor
    func testRecargaQueVoltaADanificarParaAposTresEsperasCrescentes() async throws {
        let dados = try montar(publicada: true)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        try dados.armazem.reiniciarCarga(depoisDe: 1)
        let arquivoDaCopia = dados.diretorio.appendingPathComponent("copia.sqlite")
        let arquivoDeReparo = dados.diretorio.appendingPathComponent("reparo.sqlite")
        var originalDanificado: Data?
        let parcial = try Self.pagina(id: Self.primeira, cursor: "parcial", mais: true)
        let ultima = try Self.pagina(id: Self.segunda, cursor: "final", mais: false)
        var inicios = 0
        var esperas: [Duration] = []
        let preparo = PreparoDaCopia(copia: dados.copia, esperar: { esperas.append($0) }) { pedido in
            if pedido.cursor == nil {
                inicios += 1
                return pedido.respostaSintetica(.pagina(parcial))
            }
            do {
                let arquivo = FileManager.default.fileExists(atPath: arquivoDeReparo.path) ? arquivoDeReparo : arquivoDaCopia
                let banco = try BancoLocal(arquivo: arquivo, titular: "a", chave: dados.chave, tabela: .copia)
                try Self.danificarParcial(banco)
                if arquivo == arquivoDaCopia { originalDanificado = try Data(contentsOf: arquivoDaCopia) }
            } catch { XCTFail("Não conseguiu simular o dano: \(error)") }
            return pedido.respostaSintetica(.pagina(ultima))
        }

        let resultado = try await preparo.sincronizar()
        XCTAssertEqual(resultado, .interrompida(codigo: "copia_danificada"))
        XCTAssertEqual(inicios, 4)
        XCTAssertEqual(esperas, [.milliseconds(100), .milliseconds(200), .milliseconds(400)])
        XCTAssertFalse(FileManager.default.fileExists(atPath: arquivoDeReparo.path))
        // A primeira tentativa já tinha começado no arquivo antigo. As três tentativas seguintes
        // só escreveram no reparo.
        XCTAssertEqual(try Data(contentsOf: arquivoDaCopia), try XCTUnwrap(originalDanificado))
        XCTAssertEqual(try preparo.ler()?.tarefas.map(\.entity_id), [Self.antiga])
        XCTAssertEqual(try dados.geracao.abrirPendencias().ler().registros.first?.dados, Self.pendencia)
    }

    @MainActor
    func testRecuperaPonteiroPublicadoVazioComPendenciaIntacta() async throws {
        let dados = try montar(publicada: true)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        try Data().write(to: dados.pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/atual"))
        XCTAssertThrowsError(try dados.copia.preparar())
        let diario = try Self.pagina(id: Self.antiga, cursor: "publicada", mais: false, snapshot: false)
        let preparo = PreparoDaCopia(copia: dados.copia) { $0.respostaSintetica(.pagina(diario)) }
        let resultado = try await preparo.sincronizar(recuperando: true)

        XCTAssertEqual(resultado, .pronta)
        XCTAssertEqual(try preparo.ler()?.tarefas.map(\.entity_id), [Self.antiga])
        XCTAssertEqual(try dados.geracao.abrirPendencias().ler().registros.first?.dados, Self.pendencia)
    }

    private func montar(publicada: Bool) throws -> (
        pasta: URL, copia: CopiaPorTitular, geracao: GeracaoDaCopia, armazem: ArmazemDaCopia,
        diretorio: URL, chave: SymmetricKey
    ) {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        let geracao = try copia.preparar()
        let armazem = ArmazemDaCopia(banco: try geracao.abrirCopia())
        try geracao.abrirPendencias().gravar(Self.pendencia, id: "op")
        if publicada {
            try armazem.gravar(Self.pagina(id: Self.antiga, cursor: "publicada", mais: false), titular: "a", depoisDe: 0)
            try copia.publicar(geracao)
        }
        let id = try String(contentsOf: pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo"), encoding: .utf8)
        let diretorio = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a")).appendingPathComponent(id)
        return (pasta, copia, geracao, armazem, diretorio, SymmetricKey(data: try XCTUnwrap(itens.values.first)))
    }

    private static func danificarParcial(_ banco: BancoLocal) throws {
        let parcial = try XCTUnwrap(try ArmazemDaCopia(banco: banco).marcos().emPreparo)
        try banco.gravar(Data("Conteúdo inválido".utf8), id: "\(parcial.uuidString)/tarefa~\(primeira)")
    }

    private static func pagina(id: String, cursor: String, mais: Bool, snapshot: Bool = true) throws -> PaginaDaCopia {
        try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
             "epoch":"epoca","snapshot":\(snapshot),"cursor":"\(cursor)","has_more":\(mais),"changes":[{"type":"tarefa",
             "entity_id":"\(id)","version":1,"operation":"upsert","fields":{"title":"Tarefa sintética",
             "description":"","due_on":null,"status":"open","completed_at":null}}]}
            """.utf8))
    }
}
