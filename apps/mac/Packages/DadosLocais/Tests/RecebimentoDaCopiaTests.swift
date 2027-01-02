@testable import DadosLocais
import Foundation
import XCTest

final class RecebimentoDaCopiaTests: XCTestCase {
    func testPedidoAnunciaTiposEntendidos() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let corpo = try XCTUnwrap(try JSONSerialization.jsonObject(with: JSONEncoder().encode(pedido)) as? [String: Any])
        XCTAssertEqual(corpo["types"] as? [String], ["caderno", "capaDoPainel", "curso", "evento", "evento_google", "habito", "habito_do_curso", "nota", "onboarding_conta", "perfilDaConta", "perfis_painel", "personagem_de_habitos", "plano_de_estudos", "preferencia_agenda_google", "preferencia_do_menu", "preferencia_estudos", "projeto", "projeto_da_tarefa", "reserva", "sessao_de_estudo", "tarefa", "versao_de_nota", "vinculo_de_projeto"])
    }

    func testPaginaDaContaConservaNulosEProgresso() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let json = """
        {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
         "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
         "cursor":"ponto","has_more":false,"changes":[
          {"type":"onboarding_conta","entity_id":"01990000-0000-7000-8000-000000000071","version":1,"operation":"upsert",
           "fields":{"current_step":"perfil","completed_steps":["boas_vindas"],"skipped_steps":[],"finished":false,"finished_at":null,"resume_seen":false}},
          {"type":"perfilDaConta","entity_id":"01990000-0000-7000-8000-000000000071","version":1,"operation":"upsert",
           "fields":{"name":"Sintética","preferred_name":null,"email":null,"fuso":"America/Sao_Paulo","photo_id":null,
            "links":[{"type":"portfolio","url":null},{"type":"linkedin","url":null},{"type":"instagram","url":null}]}}]}
        """
        let dados = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(Data(json.utf8), pedido: pedido))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let progresso = try XCTUnwrap(mudancas[0]["fields"] as? [String: Any])
        let perfil = try XCTUnwrap(mudancas[1]["fields"] as? [String: Any])
        XCTAssertEqual(progresso["current_step"] as? String, "perfil")
        XCTAssertTrue(progresso["finished_at"] is NSNull)
        XCTAssertTrue(perfil["preferred_name"] is NSNull)
    }

    func testPaginaDaSessaoConservaOEstado() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let estado = #"{"course_id":"01990000-0000-7000-8000-000000000023","subject_id":"01990000-0000-7000-8000-000000000024","lesson_id":null,"plan_id":null,"planned_id":null,"day":"2026-12-22","status":"concluida","accumulated_ms":0,"started_at":null,"minutes":30,"note":"Sintética"}"#
        let mudanca: [String: Any] = ["type": "sessao_de_estudo", "entity_id": "01990000-0000-7000-8000-000000000025", "version": 1, "operation": "upsert", "fields": ["state": estado]]
        let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
        let dados = try JSONSerialization.data(withJSONObject: resposta)
        let resultado = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(dados, pedido: pedido))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: resultado) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["state"] as? String, estado)
    }

    func testPaginaDaPreferenciaConservaCursoEscolhido() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let id = "01990000-0000-7000-8000-000000000023"
        let mudanca: [String: Any] = ["type": "preferencia_estudos", "entity_id": "01990000-0000-7000-8000-000000000004", "version": 2, "operation": "upsert", "fields": ["selected": id]]
        let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
        let dados = try JSONSerialization.data(withJSONObject: resposta)
        let resultado = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(dados, pedido: pedido))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: resultado) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["selected"] as? String, id)
    }

    func testPaginaDoMenuConservaAEscolhaERecusaCodigoDeFora() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        func pagina(_ atalhos: [String]) throws -> Data? {
            let campos: [String: Any] = ["format": "borda", "menu_shortcuts": atalhos, "collapsed_groups": ["pessoal"], "summaries": false]
            let mudanca: [String: Any] = ["type": "preferencia_do_menu", "entity_id": "01990000-0000-7000-8000-000000000004", "version": 2, "operation": "upsert", "fields": campos]
            let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
            return LeitorDaCopia.codificarParaMotor(try JSONSerialization.data(withJSONObject: resposta), pedido: pedido)
        }
        let dados = try XCTUnwrap(try pagina(["agenda", "painel"]))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["menu_shortcuts"] as? [String], ["agenda", "painel"])
        XCTAssertEqual(campos["summaries"] as? Bool, false)
        XCTAssertNil(try pagina(["agenda", "agenda"]))
        XCTAssertNil(try pagina(["avisos"]))
        XCTAssertNil(try pagina(["painel", "tarefas", "agenda", "habitos", "projetos", "notas"]))
    }

    func testPaginaDoPersonagemConservaAAparenciaERecusaCodigoDeFora() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        func pagina(_ tom: String) throws -> Data? {
            let campos: [String: Any] = ["haircut": "cachos", "hair_color": "ruivo", "glasses": "sem", "tone": tom, "shirt": "verde", "visible": false]
            let mudanca: [String: Any] = ["type": "personagem_de_habitos", "entity_id": "01990000-0000-7000-8000-000000000004", "version": 2, "operation": "upsert", "fields": campos]
            let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
            return LeitorDaCopia.codificarParaMotor(try JSONSerialization.data(withJSONObject: resposta), pedido: pedido)
        }
        let dados = try XCTUnwrap(try pagina("tom_3"))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["tone"] as? String, "tom_3")
        XCTAssertEqual(campos["visible"] as? Bool, false)
        XCTAssertNil(try pagina("tom_9"))
    }

    func testPaginaDaImagemDoTopoConservaNulosERecusaCodigoDeFora() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        func pagina(_ escolha: Any) throws -> Data? {
            let campos: [String: Any] = ["choice": escolha, "photo_id": NSNull(), "focus_x": 5000, "focus_y": 5000]
            let mudanca: [String: Any] = ["type": "capaDoPainel", "entity_id": "01990000-0000-7000-8000-000000000005", "version": 3, "operation": "upsert", "fields": campos]
            let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
            return LeitorDaCopia.codificarParaMotor(try JSONSerialization.data(withJSONObject: resposta), pedido: pedido)
        }
        for escolha in ["gravura_2" as Any, NSNull()] {
            let dados = try XCTUnwrap(try pagina(escolha))
            let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
            let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
            let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
            XCTAssertEqual(campos["choice"] as? String, escolha as? String)
            XCTAssertTrue(campos["photo_id"] is NSNull)
            XCTAssertEqual(Set(campos.keys), ["choice", "photo_id", "focus_x", "focus_y"])
        }
        XCTAssertNil(try pagina("gravura_3"))
    }

    func testPaginaDoCursoConservaMateriasNaCopia() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let estado = #"{"name":"Curso sintético","project_id":null,"notebook_id":null,"subjects":[]}"#
        let mudanca: [String: Any] = ["type": "curso", "entity_id": "01990000-0000-7000-8000-000000000023", "version": 1, "operation": "upsert", "fields": ["state": estado, "deleted": false]]
        let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
        let dados = try JSONSerialization.data(withJSONObject: resposta)
        let resultado = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(dados, pedido: pedido))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: resultado) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["state"] as? String, estado)
    }

    func testPaginaDosPerfisConservaEstadoNaCopia() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let estado = #"{"selected":"01990000-0000-7000-8000-000000000001","profiles":[{"id":"01990000-0000-7000-8000-000000000001","name":"Visão geral","blocks":[],"defaults":[]}]}"#
        let mudanca: [String: Any] = ["type": "perfis_painel", "entity_id": "01990000-0000-7000-8000-000000000002", "version": 2, "operation": "upsert", "fields": ["state": estado]]
        let resposta: [String: Any] = ["contract": "sync/v1", "request_id": pedido.request_id, "status": "ok", "server_time": "2026-03-16T14:00:00.000Z", "epoch": "epoca", "snapshot": true, "cursor": "ponto", "has_more": false, "changes": [mudanca]]
        let dados = try JSONSerialization.data(withJSONObject: resposta)
        let resultado = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(dados, pedido: pedido))
        let objeto = try XCTUnwrap(JSONSerialization.jsonObject(with: resultado) as? [String: Any])
        let mudancas = try XCTUnwrap(objeto["changes"] as? [[String: Any]])
        let campos = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["state"] as? String, estado)
    }

    func testPaginaAceitaCadernoENotaEDevolveOsCamposAoMotor() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[
             {"type":"caderno","entity_id":"01990000-0000-7000-8000-000000000031","version":1,
              "operation":"upsert","fields":{"name":"Sintético","created_at":"2026-03-16T14:00:00.000Z"}},
             {"type":"nota","entity_id":"01990000-0000-7000-8000-000000000032","version":2,
              "operation":"upsert","fields":{"title":"","content":null,"first_line":"Linha",
              "notebook_id":null,"archived":false,"created_at":"2026-03-16T14:00:00.000Z",
              "changed_at":"2026-03-16T14:00:00.000Z"}}]}
            """
        let paraMotor = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(Data(json.utf8), pedido: pedido))
        let lido = try XCTUnwrap(JSONSerialization.jsonObject(with: paraMotor) as? [String: Any])
        let mudancas = try XCTUnwrap(lido["changes"] as? [[String: Any]])

        let nota = try XCTUnwrap(mudancas.last?["fields"] as? [String: Any])
        XCTAssertEqual(nota["first_line"] as? String, "Linha")
        XCTAssertEqual(nota["archived"] as? Bool, false)
        XCTAssertTrue(nota["content"] is NSNull)
    }

    func testPaginaAceitaAAgendaEDevolveOsCamposDeNomeVariavel() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[
             {"type":"evento","entity_id":"01990000-0000-7000-8000-000000000041","version":3,
              "operation":"upsert","fields":{"title":"Sintético","category":"work","location":"",
              "description":"","quando":"{}","exceptions_version":2,"excluido":false,
              "exception_2026_03_17":"{\\"replacement\\":null}"}},
             {"type":"reserva","entity_id":"01990000-0000-7000-8000-000000000042","version":1,
              "operation":"upsert","fields":{"task_id":"01990000-0000-7000-8000-000000000043",
              "quando":"{}","excluido":false}},
             {"type":"evento_google","entity_id":"01990000-0000-7000-8000-000000000044","version":1,
              "operation":"upsert","fields":{"connection_id":"01990000-0000-7000-8000-000000000045",
              "connection_label":"Conta","calendar_id":"c","external_id":"e","title":null,
              "cancelled":false,"attendees":"[]","attendees_incomplete":false,"recurrence":"[]",
              "event_changed_at":"2026-03-16T14:00:00.000Z"}}]}
            """
        let paraMotor = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(Data(json.utf8), pedido: pedido))
        let lido = try XCTUnwrap(JSONSerialization.jsonObject(with: paraMotor) as? [String: Any])
        let mudancas = try XCTUnwrap(lido["changes"] as? [[String: Any]])

        XCTAssertEqual(mudancas.count, 3)
        let evento = try XCTUnwrap(mudancas.first?["fields"] as? [String: Any])
        XCTAssertEqual(evento["exception_2026_03_17"] as? String, #"{"replacement":null}"#)
        XCTAssertEqual(evento["exceptions_version"] as? Int, 2)
        XCTAssertEqual(evento["excluido"] as? Bool, false)
    }

    func testTipoDesconhecidoNaoPassaNemComoExclusao() {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[{"type":"desconhecido",
             "entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"delete"}]}
            """
        guard case .falha = LeitorDaCopia.interpretar(Data(json.utf8), pedido: pedido) else {
            return XCTFail("Tipo desconhecido foi aceito")
        }
    }

    func testPaginaAceitaSituacoesDaListaEPreservaOsCampos() throws {
        for situacao in ["open", "in_progress", "paused", "cancelled", "done"] {
            guard case .pagina(let pagina) = resposta(situacao) else {
                XCTFail("A página recusou a situação \(situacao)")
                continue
            }
            let campos = try XCTUnwrap(pagina.changes.first?.fields)
            let json = try XCTUnwrap(
                JSONSerialization.jsonObject(with: JSONEncoder().encode(campos)) as? [String: Any])
            XCTAssertEqual(json["description"] as? String, "Descrição sintética")
            XCTAssertEqual(json["due_on"] as? String, "2026-03-17")
            XCTAssertEqual(json["due_time"] as? String, "08:30")
            XCTAssertEqual(json["priority"] as? Int, 2)
            XCTAssertEqual(json["status"] as? String, situacao)
            if situacao == "done" {
                XCTAssertEqual(json["completed_at"] as? String, "2026-03-16T14:00:00.000Z")
            } else {
                XCTAssertTrue(json["completed_at"] is NSNull)
            }
        }
    }

    func testCopiaGuardaSituacaoFuturaEPedeAtualizacao() throws {
        guard case .pagina(let pagina) = resposta("blocked") else {
            return XCTFail("A situação futura descartou uma página válida")
        }
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        let geracao = try copia.preparar()
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: "a", depoisDe: 0)
        try copia.publicar(geracao)
        let reaberta = try XCTUnwrap(try copia.abrir())
        let lida = try ArmazemDaCopia(banco: reaberta.abrirCopia()).ler()
        XCTAssertEqual(lida.tarefas.first?.fields?.status, "blocked")
        XCTAssertEqual(DisponibilidadeDaCopia(leitura: lida), .precisaAtualizar(ultimaAtualizacao: "2026-03-16T14:00:00.000Z"))
    }

    func testPaginaDoMotorLevaHabitoComDiasMetasEPausas() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")

        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[{"type":"habito",
             "entity_id":"01990000-0000-7000-8000-000000000022","version":3,"operation":"upsert",
             "fields":{"name":"Hábito sintético","icon":"book","started_on":"2026-03-02",
             "day_2026_03_16":true,"goal_2026_03_02":3,"weekdays_2026_03_02":21,
             "pause_2026_03_09":"2026-03-10",
             "archive_2026_03_12":null,"campo_novo":1}}]}
            """
        let dados = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(Data(json.utf8), pedido: pedido))
        let pagina = try XCTUnwrap(JSONSerialization.jsonObject(with: dados) as? [String: Any])
        let campos = try XCTUnwrap(
            (pagina["changes"] as? [[String: Any]])?.first?["fields"] as? [String: Any])
        XCTAssertEqual(campos["name"] as? String, "Hábito sintético")
        XCTAssertEqual(campos["day_2026_03_16"] as? Bool, true)
        XCTAssertEqual(campos["goal_2026_03_02"] as? Int, 3)
        XCTAssertEqual(campos["weekdays_2026_03_02"] as? Int, 21)
        XCTAssertEqual(campos["pause_2026_03_09"] as? String, "2026-03-10")
        XCTAssertTrue(campos["archive_2026_03_12"] is NSNull)
        XCTAssertNil(campos["campo_novo"])

        let semNome = json.replacingOccurrences(of: #""name":"Hábito sintético""#, with: #""name":"""#)
        XCTAssertNil(LeitorDaCopia.codificarParaMotor(Data(semNome.utf8), pedido: pedido))
    }

    /// O projeto de uma tarefa tem o identificador dela: um não pode tomar o lugar do outro. O
    /// vínculo de um tipo que este app não conhece é guardado, e a tela o mostra sem nome.
    func testProjetosEntramNaCopiaSemTomarOLugarDaTarefa() throws {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let tarefa = "01990000-0000-7000-8000-000000000041"
        let projeto = "01990000-0000-7000-8000-000000000042"
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[
             {"type":"projeto","entity_id":"\(projeto)","version":1,"operation":"upsert",
              "fields":{"name":"Sintético","archived":false,"created_at":"2026-03-16T14:00:00.000000Z"}},
             {"type":"projeto_da_tarefa","entity_id":"\(tarefa)","version":2,"operation":"upsert",
              "fields":{"project":null}},
             {"type":"tarefa","entity_id":"\(tarefa)","version":1,"operation":"upsert",
              "fields":{"title":"Tarefa","description":"","due_on":null,"due_time":null,
              "status":"open","completed_at":null}},
             {"type":"vinculo_de_projeto","entity_id":"01990000-0000-7000-8000-000000000043",
              "version":1,"operation":"upsert","fields":{"project":"\(projeto)","kind":"curso_futuro",
              "target":"01990000-0000-7000-8000-000000000044",
              "created_at":"2026-03-16T14:00:00.000000Z"}}]}
            """
        let paraMotor = try XCTUnwrap(LeitorDaCopia.codificarParaMotor(Data(json.utf8), pedido: pedido))
        let lido = try XCTUnwrap(JSONSerialization.jsonObject(with: paraMotor) as? [String: Any])
        let mudancas = try XCTUnwrap(lido["changes"] as? [[String: Any]])
        let ligacao = try XCTUnwrap(mudancas[1]["fields"] as? [String: Any])
        XCTAssertTrue(ligacao["project"] is NSNull)

        guard case .pagina(let pagina) = LeitorDaCopia.interpretar(Data(json.utf8), pedido: pedido) else {
            return XCTFail("A página sintética foi recusada")
        }
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        let geracao = try copia.preparar()
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: "a", depoisDe: 0)
        try copia.publicar(geracao)
        let reaberta = try XCTUnwrap(try copia.abrir())
        let lida = try ArmazemDaCopia(banco: reaberta.abrirCopia()).ler()
        XCTAssertEqual(lida.tarefas.map(\.entity_id), [tarefa])
        XCTAssertEqual(lida.outros.map(\.type).sorted(),
                       ["projeto", "projeto_da_tarefa", "vinculo_de_projeto"])
    }

    private func resposta(_ situacao: String) -> RespostaDaCopia {
        let pedido = PedidoDeCopia(cursor: nil, titular: "a")
        let conclusao = situacao == "done" ? #""2026-03-16T14:00:00.000Z""# : "null"
        let json = """
            {"contract":"sync/v1","request_id":"\(pedido.request_id)","status":"ok",
             "server_time":"2026-03-16T14:00:00.000Z","epoch":"epoca","snapshot":true,
             "cursor":"ponto","has_more":false,"changes":[{"type":"tarefa",
             "entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert",
             "fields":{"title":"Tarefa","description":"Descrição sintética","due_on":"2026-03-17",
             "due_time":"08:30","priority":2,"status":"\(situacao)","completed_at":\(conclusao)}}]}
            """
        return LeitorDaCopia.interpretar(Data(json.utf8), pedido: pedido)
    }
}
