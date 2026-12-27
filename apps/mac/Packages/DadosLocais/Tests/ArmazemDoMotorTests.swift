@testable import DadosLocais
import Foundation
import XCTest

final class ArmazemDoMotorTests: XCTestCase {
    func testReabreTransacaoInteiraERecusaRevisaoAntiga() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var chaves: [String: Data] = [:]
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: "conta-sintetica",
            chaves: ChavesDaCopia(
                ler: { chaves[$0] }, abrir: { chaves[$0] }, guardar: { chaves[$1] = $0 },
                apagar: { chaves[$0] = nil }, nomes: { Array(chaves.keys) }))
        let geracao = try copia.preparar()
        let nativo = try ArmazemDoMotor(geracao: geracao)
        let primeira = try abrir(nativo, geracao: geracao)
        let revisao = try XCTUnwrap(primeira["revisao"] as? String)
        let tarefa = "01990000-0000-7000-8000-000000000011"
        let operacao = "01990000-0000-7000-8000-000000000012"
        let titulo = "Tarefa sintética no armazém do motor"
        let registro: [String: Any] = [
            "tipo": "gravar", "id": "copia." + tarefa,
            "valor": ["type": "tarefa", "entity_id": tarefa, "version": 1, "fields": ["title": titulo]],
        ]
        let fila: [String: Any] = [
            "tipo": "gravar", "id": "fila." + operacao,
            "valor": ["ordem": 1, "pendencia": ["comando": ["operation_id": operacao]]],
        ]
        let incompleta = try JSONSerialization.data(withJSONObject: [registro, ["tipo": "falha_injetada"]])
        XCTAssertThrowsError(try nativo.aplicar(incompleta, revisao: revisao))
        XCTAssertEqual(try chavesDaPagina(abrir(nativo, geracao: geracao)), ["marcos"])

        let juntas = try JSONSerialization.data(withJSONObject: [registro, fila])
        _ = try nativo.aplicar(juntas, revisao: revisao)
        XCTAssertThrowsError(try nativo.aplicar(juntas, revisao: revisao))
        let reaberto = try ArmazemDoMotor(geracao: geracao)
        XCTAssertEqual(try chavesDaPagina(abrir(reaberto, geracao: geracao)), ["copia." + tarefa, "fila." + operacao, "marcos"])
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)

        let arquivo = try XCTUnwrap(
            try FileManager.default.subpathsOfDirectory(atPath: pasta.path)
                .first { $0.hasSuffix("/motor.sqlite") })
        let bruto = try Data(contentsOf: pasta.appendingPathComponent(arquivo))
        XCTAssertNil(bruto.range(of: Data(titulo.utf8)))
    }

    func testNasceDaCopiaComTarefasEHabitos() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var chaves: [String: Data] = [:]
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: "a",
            chaves: ChavesDaCopia(
                ler: { chaves[$0] }, abrir: { chaves[$0] }, guardar: { chaves[$1] = $0 },
                apagar: { chaves[$0] = nil }, nomes: { Array(chaves.keys) }))
        let geracao = try copia.preparar()
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let tarefa = "01990000-0000-7000-8000-000000000031"
        let habito = "01990000-0000-7000-8000-000000000032"
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[
             {"type":"habito","entity_id":"\(habito)","version":1,"operation":"upsert",
              "fields":{"name":"Ler","icon":"book","started_on":"2026-03-02"}},
             {"type":"tarefa","entity_id":"\(tarefa)","version":1,"operation":"upsert",
              "fields":{"title":"Tarefa","description":"","due_on":null,"due_time":null,
              "status":"open","completed_at":null}}]}
            """
        guard case .pagina(let pagina) = LeitorDaCopia.interpretar(Data(json.utf8), pedido: pedido) else {
            return XCTFail("A página sintética foi recusada")
        }
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: "a", depoisDe: 0)
        try copia.publicar(geracao)
        let publicada = try XCTUnwrap(try copia.abrir())
        XCTAssertEqual(try ArmazemDaCopia(banco: publicada.abrirCopia()).ler().tarefas.map(\.entity_id), [tarefa])

        let motor = try ArmazemDoMotor(geracao: publicada)
        XCTAssertEqual(try chavesDaPagina(abrir(motor, geracao: publicada)).sorted(),
                       ["copia.habito~" + habito, "copia.tarefa~" + tarefa, "marcos"])
    }

    func testCopiaPreservaPerfisEOutroTipoComMesmoIdentificador() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var chaves: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { chaves[$0] }, abrir: { chaves[$0] }, guardar: { chaves[$1] = $0 },
            apagar: { chaves[$0] = nil }, nomes: { Array(chaves.keys) }))
        let geracao = try copia.preparar()
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let id = "01990000-0000-7000-8000-000000000002"
        let estado = #"{"selected":"01990000-0000-7000-8000-000000000001","profiles":[{"id":"01990000-0000-7000-8000-000000000001","name":"Visão geral","blocks":[],"defaults":[]}]}"#
        let mudancas: [[String: Any]] = [
            ["type": "perfis_painel", "entity_id": id, "version": 2, "operation": "upsert", "fields": ["state": estado]],
            ["type": "tarefa", "entity_id": id, "version": 1, "operation": "upsert", "fields": ["title": "Tarefa sintética", "description": "", "status": "open", "due_on": NSNull(), "due_time": NSNull(), "completed_at": NSNull()]],
        ]
        let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": mudancas]
        let dados = try JSONSerialization.data(withJSONObject: resposta)
        guard case .pagina(let pagina) = LeitorDaCopia.interpretar(dados, pedido: pedido) else {
            return XCTFail("A página de dois tipos foi recusada")
        }
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: "a", depoisDe: 0)
        try copia.publicar(geracao)
        let publicada = try XCTUnwrap(try copia.abrir())
        let motor = try ArmazemDoMotor(geracao: publicada)
        let linhas = try abrir(motor, geracao: publicada)
        XCTAssertEqual(try chavesDaPagina(linhas).sorted(), ["copia.perfis_painel~" + id, "copia.tarefa~" + id, "marcos"])
        let registros = try XCTUnwrap(linhas["linhas"] as? [[String: Any]])
        let perfil = try XCTUnwrap(registros.first { ($0["id"] as? String)?.hasPrefix("copia.perfis_painel~") == true }?["valor"] as? [String: Any])
        let campos = try XCTUnwrap(perfil["fields"] as? [String: Any])
        XCTAssertEqual(campos["state"] as? String, estado)
    }

    /// Registro que ficasse só na cópia voltaria ao motor apenas quando mudasse: a versão que
    /// espera escolha precisa nascer nele junto com a nota.
    func testNasceDaCopiaComAVersaoDaNota() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var chaves: [String: Data] = [:]
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: "a",
            chaves: ChavesDaCopia(
                ler: { chaves[$0] }, abrir: { chaves[$0] }, guardar: { chaves[$1] = $0 },
                apagar: { chaves[$0] = nil }, nomes: { Array(chaves.keys) }))
        let geracao = try copia.preparar()
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let nota = "01990000-0000-7000-8000-000000000041"
        let versao = "01990000-0000-7000-8000-000000000042"
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[
             {"type":"nota","entity_id":"\(nota)","version":2,"operation":"upsert",
              "fields":{"title":"Ata","content":"{}","first_line":"","notebook_id":null,
              "archived":false,"created_at":"2026-03-16T12:00:00.000Z",
              "changed_at":"2026-03-16T13:00:00.000Z"}},
             {"type":"versao_de_nota","entity_id":"\(versao)","version":1,"operation":"upsert",
              "fields":{"note_id":"\(nota)","title":"Ata","content":"{}","written_channel":"mac",
              "created_at":"2026-03-16T13:30:00.000Z"}}]}
            """
        guard case .pagina(let pagina) = LeitorDaCopia.interpretar(Data(json.utf8), pedido: pedido) else {
            return XCTFail("A página sintética foi recusada")
        }
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: "a", depoisDe: 0)
        try copia.publicar(geracao)
        let publicada = try XCTUnwrap(try copia.abrir())

        let motor = try ArmazemDoMotor(geracao: publicada)
        XCTAssertEqual(try chavesDaPagina(abrir(motor, geracao: publicada)).sorted(),
                       ["copia.nota~" + nota, "copia.versao_de_nota~" + versao, "marcos"])
    }

    private func abrir(_ armazem: ArmazemDoMotor, geracao: GeracaoDaCopia) throws -> [String: Any] {
        try XCTUnwrap(
            try JSONSerialization.jsonObject(
                with: armazem.ler(geracao: geracao, depois: nil, revisao: nil, fuso: "America/Sao_Paulo"))
                as? [String: Any])
    }

    private func chavesDaPagina(_ pagina: [String: Any]) throws -> [String] {
        try XCTUnwrap(pagina["linhas"] as? [[String: Any]]).compactMap { $0["id"] as? String }
    }
}
