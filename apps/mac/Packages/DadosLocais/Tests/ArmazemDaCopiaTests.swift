import CryptoKit
@testable import DadosLocais
import Foundation
import XCTest

final class ArmazemDaCopiaTests: XCTestCase {
    func testRetomaCargaConferidaSemTocarNasPendencias() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let chave = SymmetricKey(size: .bits256)
        let arquivo = pasta.appendingPathComponent("copia.sqlite")
        let fila = pasta.appendingPathComponent("pendencias.sqlite")
        do {
            let pendencias = try BancoLocal(arquivo: fila, titular: "a", chave: chave, tabela: .pendencias)
            try pendencias.gravar(Data("Pendência sintética".utf8), id: "op")
        }
        let antes = try Data(contentsOf: fila)
        func abrir() throws -> ArmazemDaCopia {
            ArmazemDaCopia(banco: try BancoLocal(arquivo: arquivo, titular: "a", chave: chave, tabela: .copia))
        }

        let a = "01990000-0000-7000-8000-000000000021"
        let b = "01990000-0000-7000-8000-000000000022"
        do {
            let primeira = try abrir()
            XCTAssertFalse(try primeira.ler().conferida)
            try primeira.gravar(pagina(id: a, epoca: "antiga", cursor: "fim", mais: false), titular: "a", depoisDe: 0)
            try primeira.reiniciarCarga(depoisDe: 1)
            try primeira.gravar(pagina(id: b, epoca: "nova", cursor: "continuar", mais: true), titular: "a", depoisDe: 2)
            let vigente = try primeira.ler()
            XCTAssertEqual(vigente.tarefas.map(\.entity_id), [a])
            XCTAssertEqual(vigente.estado.cursor, "continuar")
        }

        let reaberta = try abrir()
        let marcos = try reaberta.marcos()
        XCTAssertFalse(try reaberta.gravar(pagina(id: a, epoca: "antiga", cursor: "velho", mais: false), titular: "a", depoisDe: 2))
        try reaberta.gravar(pagina(id: b, epoca: "nova", cursor: "pronta", mais: false), titular: "a", depoisDe: marcos.paginas)
        let pronta = try reaberta.ler()
        XCTAssertTrue(pronta.conferida)
        XCTAssertEqual(pronta.tarefas.map(\.entity_id), [b])
        XCTAssertEqual(pronta.estado.cursor, "pronta")
        XCTAssertEqual(try Data(contentsOf: fila), antes)
    }

    @MainActor
    func testPrimeiraCargaRetomaDepoisDeFecharSemPublicarPaginaParcial() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) })
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: chaves)
        let id = "01990000-0000-7000-8000-000000000021"
        let parcial = try pagina(id: id, epoca: "epoca", cursor: "continuar", mais: true)
        let pronta = try pagina(id: id, epoca: "epoca", cursor: "diario", mais: false)
        let emDia = try pagina(id: id, epoca: "epoca", cursor: "diario", mais: false, snapshot: false)

        do {
            let preparo = PreparoDaCopia(copia: copia) { pedido in
                pedido.respostaSintetica(pedido.cursor == nil ? .pagina(parcial) : .falha(codigo: "sem_internet"))
            }
            let caiu = try await preparo.sincronizar()
            XCTAssertEqual(caiu, .interrompida(codigo: "sem_internet"))
            XCTAssertNil(try preparo.ler())
        }

        var cursores: [String?] = []
        let reaberta = PreparoDaCopia(copia: copia) { pedido in
            cursores.append(pedido.cursor)
            return pedido.respostaSintetica(.pagina(pedido.cursor == "continuar" ? pronta : emDia))
        }
        let resultado = try await reaberta.sincronizar()
        XCTAssertEqual(resultado, .pronta)
        XCTAssertEqual(cursores, ["continuar", "diario"])
        let leitura = try XCTUnwrap(try reaberta.ler())
        XCTAssertTrue(leitura.conferida)
        XCTAssertEqual(leitura.tarefas.map(\.entity_id), [id])
    }

    @MainActor
    func testRefazArquivoSQLiteEstragadoComAMesmaChaveESemAbrirPendencias() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) })
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: chaves)
        let id = "01990000-0000-7000-8000-000000000021"
        let pronta = try pagina(id: id, epoca: "epoca", cursor: "diario", mais: false)
        let geracao = try copia.preparar()
        do {
            let armazem = try ArmazemDaCopia(banco: geracao.abrirCopia())
            try armazem.gravar(pronta, titular: "a", depoisDe: 0)
            try geracao.abrirPendencias().gravar(Data("Pendência sintética".utf8), id: "pendencia")
            try copia.publicar(geracao)
        }
        let raiz = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a"))
        let diretorios = try FileManager.default.contentsOfDirectory(at: raiz, includingPropertiesForKeys: nil)
        let diretorio = try XCTUnwrap(diretorios.first { UUID(uuidString: $0.lastPathComponent) != nil })
        let sqlite = diretorio.appendingPathComponent("copia.sqlite")
        let fila = diretorio.appendingPathComponent("pendencias.sqlite")
        let danificado = Data("arquivo que o SQLite não abre".utf8)
        try danificado.write(to: sqlite)
        let originais = itens
        let pendencias = try Data(contentsOf: fila)

        let semRede = PreparoDaCopia(copia: copia) { $0.respostaSintetica(.falha(codigo: "sem_internet")) }
        let caiu = try await semRede.sincronizar()
        XCTAssertEqual(caiu, .interrompida(codigo: "sem_internet"))
        XCTAssertEqual(try Data(contentsOf: sqlite), danificado)
        XCTAssertEqual(try Data(contentsOf: fila), pendencias)

        let comRede = PreparoDaCopia(copia: copia) { $0.respostaSintetica(.pagina(pronta)) }
        let resultado = try await comRede.sincronizar()
        XCTAssertEqual(resultado, .pronta)
        XCTAssertEqual(try comRede.ler()?.tarefas.map(\.entity_id), [id])
        XCTAssertEqual(try Data(contentsOf: fila), pendencias)
        XCTAssertEqual(itens, originais)
    }

    @MainActor
    func testCursorVencidoNaMesmaEpocaRefazCopiaEPreservaPendencia() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) })
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: chaves)
        let publicada = try copia.preparar()
        let antiga = "01990000-0000-7000-8000-000000000021"
        let nova = "01990000-0000-7000-8000-000000000022"
        let epoca = "mesma-epoca"
        let pendente = Data("Pendência que ainda não subiu".utf8)
        try publicada.abrirPendencias().gravar(pendente, id: "op")
        try ArmazemDaCopia(banco: publicada.abrirCopia()).gravar(
            pagina(id: antiga, epoca: epoca, cursor: "velho", mais: false), titular: "a", depoisDe: 0)
        try copia.publicar(publicada)

        let recarga = try pagina(id: nova, epoca: epoca, cursor: "novo", mais: false)
        let diario = try pagina(id: nova, epoca: epoca, cursor: "novo", mais: false, snapshot: false)
        var pedidos: [String?] = []
        let preparo = PreparoDaCopia(copia: copia) { pedido in
            pedidos.append(pedido.cursor)
            switch pedido.cursor {
            case "velho": return pedido.respostaSintetica(.cursorVencido(epoca: epoca))
            case nil: return pedido.respostaSintetica(.pagina(recarga))
            case "novo": return pedido.respostaSintetica(.pagina(diario))
            default: return pedido.respostaSintetica(.falha(codigo: "sem_resposta"))
            }
        }
        let resultado = try await preparo.sincronizar()
        XCTAssertEqual(resultado, .pronta)
        XCTAssertEqual(pedidos, ["velho", nil, "novo"])
        XCTAssertEqual(try preparo.ler()?.tarefas.map(\.entity_id), [nova])
        XCTAssertEqual(try publicada.abrirPendencias().ler().registros.first?.dados, pendente)
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
    }

    private func pagina(id: String, epoca: String, cursor: String, mais: Bool, snapshot: Bool = true) throws -> PaginaDaCopia {
        try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"pedido","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
            "epoch":"\(epoca)","snapshot":\(snapshot),"cursor":"\(cursor)","has_more":\(mais),
            "changes":[{"type":"tarefa","entity_id":"\(id)","version":1,"operation":"upsert",
              "fields":{"title":"Tarefa sintética","description":"","due_on":null,"status":"open","completed_at":null}}]}
            """.utf8))
    }
}
