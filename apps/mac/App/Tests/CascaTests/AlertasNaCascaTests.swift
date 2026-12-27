import Alertas
import AppKit
import DadosLocais
import ShellKit
import XCTest

@testable import Casca

/// A central de notificações de mentira: guarda o que ficaria agendado.
@MainActor
private final class NotificacoesDeMentira: CentralDoMac {
    var permissaoAtual = PermissaoDeAlerta.concedida
    var aceita = true
    private(set) var pedidosDePermissao = 0
    private(set) var agendados: [String: Alerta] = [:]
    private(set) var agendamentos = 0

    func permissao() async -> PermissaoDeAlerta { permissaoAtual }
    func pedirPermissao() async -> Bool {
        pedidosDePermissao += 1
        permissaoAtual = aceita ? .concedida : .negada
        return aceita
    }
    func pendentes() async -> [AlertaPendente] {
        agendados.values.map {
            AlertaPendente(identificador: $0.identificador, assinatura: $0.assinatura, item: $0.item)
        }
    }
    func agendar(_ alerta: Alerta) async {
        agendamentos += 1
        agendados[alerta.identificador] = alerta
    }
    func cancelar(_ identificadores: [String]) { identificadores.forEach { agendados[$0] = nil } }
    func cancelarTudo() { agendados = [:] }

    var itens: [String] { agendados.values.sorted { $0.quando < $1.quando }.map(\.item) }
}

/// A central de avisos do serviço: responde o que o teste disser, ou cai a rede.
private actor CentralDeAvisosFalsa: Servico {
    private var relacao = Data()
    private var semInternet = false
    private(set) var consultas = 0

    func responder(_ dados: Data) { (relacao, semInternet) = (dados, false) }
    func cairARede() { semInternet = true }
    func conta(tela: Int) -> RespostaDoServico { RespostaDoServico(.conta("conta-a")) }
    func consultar(_ nome: String, parametros: [String: String], tela: Int) -> RespostaDoServico {
        consultas += 1
        if semInternet { return RespostaDoServico(.falha(codigo: "sem_internet", mensagem: "Sem internet.")) }
        return RespostaDoServico(.dados(relacao))
    }
    func enviar(_ operacao: Data, tela: Int) -> RespostaDoServico {
        RespostaDoServico(.recibo(Data("{}".utf8)))
    }
}

@MainActor
private final class CopiaComAvisos: CopiaNaCasca {
    var guardados: [String: Data] = [:]
    var tarefas: TarefasNoMac?
    var trancada = false

    func contaMudou(de anterior: String?, para nova: String?) {}
    func situacao(tela: Int) -> RespostaDoServico { RespostaDoServico(.dados(Data("{}".utf8))) }
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico {
        situacao(tela: tela)
    }
    func pendencias(de titular: String) -> Int? { 0 }
    func apagar(de titular: String) async throws { guardados[titular] = nil }
    func guardarPrevistos(_ dados: Data, de titular: String) { guardados[titular] = dados }
    func previstos(de titular: String) -> Data? { guardados[titular] }
    func apagarPrevistos(de titular: String) { guardados[titular] = nil }
    func tarefasNoMac(de titular: String) -> TarefasNoMac? { tarefas }
    func trancadaPorPrazo(de titular: String) -> Bool { trancada }
}

@MainActor
final class AlertasNaCascaTests: XCTestCase {
    private static let agora = Date(timeIntervalSince1970: 1_798_358_400)  // 2026-12-27T08:00:00Z
    private var notificacoes: NotificacoesDeMentira!
    private var central: CentralDeAvisosFalsa!
    private var copia: CopiaComAvisos!
    private var entrada: EntradaFalsa!
    private var casca: Casca!
    private var dominio = ""
    private var pasta: URL!

    override func setUp() async throws {
        dominio = "alertas." + UUID().uuidString
        (notificacoes, central) = (NotificacoesDeMentira(), CentralDeAvisosFalsa())
        (copia, entrada) = (CopiaComAvisos(), EntradaFalsa())
        await entrada.conectar("conta-a")
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(dominio)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
        try Data("<!doctype html><title>pacote sintético</title>".utf8)
            .write(to: pasta.appendingPathComponent("index.html"))
        casca = Casca(
            pacote: Pacote(raiz: pasta), servico: central,
            entrada: entrada, dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
        casca.alertas = AlertasNoMac(
            central: notificacoes, preferencias: try XCTUnwrap(UserDefaults(suiteName: dominio)),
            agora: { Self.agora })
        casca.conta = "conta-a"
    }

    override func tearDown() async throws {
        UserDefaults().removePersistentDomain(forName: dominio)
        try? FileManager.default.removeItem(at: pasta)
    }

    private func item(_ numero: Int) -> String { String(format: "01990000-0000-7000-8000-%012d", numero) }

    private func relacao(_ avisos: [(Int, String, String)]) throws -> Data {
        let linhas = avisos.map { numero, tipo, devido in
            ["id": "aviso-\(numero)", "tipo": tipo, "item": item(numero),
             "titulo": "Energia R$ 230,00", "devido": devido]
        }
        return try JSONSerialization.data(
            withJSONObject: ["agora": "2026-12-27T08:00:00.000Z", "proximos": linhas])
    }

    private func sincronizar(consultando: Bool = true) async {
        casca.acompanharAlertas(consultando: consultando)
        await casca.rodadaDeAlertas?.value
    }

    private func esperar(_ condicao: () -> Bool) async throws {
        for _ in 0..<200 where !condicao() { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(condicao())
    }

    /// Critério 1: o alerta fica no sistema, na hora, e a falta de internet não o tira.
    func testOAlertaDasNoveContinuaAgendadoSemInternet() async throws {
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        await central.cairARede()
        await sincronizar()
        XCTAssertEqual(notificacoes.itens, [item(1)])
        XCTAssertEqual(
            notificacoes.agendados.values.first?.quando, Self.agora.addingTimeInterval(3600))
        XCTAssertEqual(notificacoes.agendamentos, 1)
    }

    /// Exemplo 1: o clique abre a tarefa. O alerta de outra conta não abre nada.
    func testOCliqueAbreATarefaSoDaContaDoAlerta() async throws {
        await casca.abrirAlerta(tipo: "tarefa", item: item(1), conta: Planejamento.marcaDaConta("conta-b"))
        XCTAssertNil(casca.webView.url)
        await casca.abrirAlerta(tipo: "tarefa", item: item(1), conta: Planejamento.marcaDaConta("conta-a"))
        let destino = Identidade.inicio + "tarefas?tarefa=" + item(1)
        try await esperar { casca.webView.url?.absoluteString == destino }
    }

    /// Critério 2: concluído no navegador, a sincronização tira o alerta.
    func testConcluidoNoNavegadorASincronizacaoCancela() async throws {
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        try await central.responder(relacao([]))
        await sincronizar()
        XCTAssertEqual(notificacoes.itens, [])
    }

    func testConcluidoNesteMacSemRedeCancelaEReaberto() async throws {
        try await central.responder(
            relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z"), (2, "tarefa", "2026-12-27T10:00:00.000Z")]))
        await sincronizar()
        await central.cairARede()
        copia.tarefas = TarefasNoMac(hora: nil, presentes: [], inativas: [item(1)])
        await sincronizar(consultando: false)
        XCTAssertEqual(notificacoes.itens, [item(2)])
        copia.tarefas = TarefasNoMac(hora: nil, presentes: [], inativas: [])
        await sincronizar(consultando: false)
        XCTAssertEqual(notificacoes.itens, [item(1), item(2)])
    }

    /// A central vem de uma visita antiga: o que a cópia, mais nova, não tem mais, não é agendado.
    func testRelacaoAntigaNaoAgendaOExcluidoNemOConcluido() async throws {
        copia.guardados["conta-a"] = try relacao([
            (1, "tarefa", "2026-12-27T09:00:00.000Z"), (2, "tarefa", "2026-12-27T10:00:00.000Z"),
            (3, "tarefa", "2026-12-27T11:00:00.000Z"),
        ])
        copia.tarefas = TarefasNoMac(
            hora: "2026-12-27T08:30:00.000Z", presentes: [item(2), item(3)], inativas: [item(2)])
        await sincronizar(consultando: false)
        XCTAssertEqual(notificacoes.itens, [item(3)])
    }

    /// Critério 3 e exemplo 2: saindo de A e entrando B, nenhum alerta de A.
    func testSairCancelaTudoEEntrarBNaoMostraAlertaDeA() async throws {
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        _ = await casca.atenderASaida(.sair(vistas: 0))
        XCTAssertEqual(notificacoes.itens, [])
        XCTAssertNil(copia.guardados["conta-a"])
        // Uma rodada atrasada, sem conta, não agenda nada.
        await sincronizar()
        XCTAssertEqual(notificacoes.itens, [])

        try await central.responder(relacao([(2, "tarefa", "2026-12-27T09:00:00.000Z")]))
        casca.seguir("conta-b", de: casca.webView)
        try await esperar { notificacoes.itens == [item(2)] }
    }

    func testATrocaDeContaTiraOsAlertasAntesDaNova() async throws {
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        await central.cairARede()
        casca.seguir("conta-b", de: casca.webView)
        XCTAssertEqual(notificacoes.itens, [])
        XCTAssertNil(copia.guardados["conta-a"])
    }

    func testOsTrintaDiasSemContatoTiramOsAlertas() async throws {
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        copia.trancada = true
        await sincronizar(consultando: false)
        XCTAssertEqual(notificacoes.itens, [])
        XCTAssertNil(copia.guardados["conta-a"])
    }

    /// Critério 4: negada, nada é agendado, e a central segue sendo lida.
    func testPermissaoNegadaNaoAgendaEACentralContinua() async throws {
        notificacoes.permissaoAtual = .indefinida
        notificacoes.aceita = false
        var explicacoes = 0
        casca.alertas?.explicar = {
            explicacoes += 1
            return true
        }
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        await sincronizar()
        XCTAssertEqual(explicacoes, 1)
        XCTAssertEqual(notificacoes.pedidosDePermissao, 1)
        XCTAssertEqual(notificacoes.itens, [])
        let consultas = await central.consultas
        XCTAssertEqual(consultas, 2)
        guard case .dados(let dados) = await casca.atenderOsAlertas(.situacao).resultado else {
            return XCTFail("sem situação")
        }
        let situacao = try XCTUnwrap(try JSONSerialization.jsonObject(with: dados) as? [String: Any])
        XCTAssertEqual(situacao["permissao"] as? String, "negada")
    }

    func testAExplicacaoVemAntesEAdiadaNaoPede() async throws {
        notificacoes.permissaoAtual = .indefinida
        casca.alertas?.explicar = { false }
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        XCTAssertEqual(notificacoes.pedidosDePermissao, 0)
        _ = await casca.atenderOsAlertas(.pedir)
        try await esperar { notificacoes.itens == [item(1)] }
    }

    /// Critério 5: nenhum valor aparece, mesmo com o título ligado.
    func testContaAPagarNaoMostraValorNemComOTituloLigado() async throws {
        casca.alertas?.mostrarTitulo = true
        try await central.responder(relacao([(1, "contaapagar", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        XCTAssertEqual(notificacoes.agendados.values.map(\.texto), ["Você tem um aviso"])
    }

    func testDesligarTiraOsAlertasELigarRepoe() async throws {
        try await central.responder(relacao([(1, "tarefa", "2026-12-27T09:00:00.000Z")]))
        await sincronizar()
        _ = await casca.atenderOsAlertas(.desligar)
        await casca.rodadaDeAlertas?.value
        XCTAssertEqual(notificacoes.itens, [])
        _ = await casca.atenderOsAlertas(.ligar)
        try await esperar { notificacoes.itens == [item(1)] }
    }
}
