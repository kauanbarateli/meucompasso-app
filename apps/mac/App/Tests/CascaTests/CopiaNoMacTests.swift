import Acesso
@testable import Casca
import DadosLocais
import Foundation
import Security
import ShellKit
import WebKit
import XCTest

final class CopiaNoMacTests: XCTestCase {
    @MainActor
    func testRecusaSoDaCargaProtegeACopiaMesmoAposQuedaEReabertura() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let cofre = CofreSinteticoDaCopia()
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServidorDaRecusaDaCopia.self]
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"))
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        let titular = "conta-a"
        let tela = 1
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: titular,
            chaves: ChavesDaCopia(ler: cofre.ler, abrir: cofre.lerPerguntando, guardar: cofre.guardar,
                                  apagar: cofre.apagar, nomes: cofre.nomes))
        let geracao = try copia.preparar()
        let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
             "epoch":"epoca","snapshot":true,"cursor":"diario","has_more":false,"changes":[]}
            """.utf8))
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: titular, depoisDe: 0)
        try geracao.abrirPendencias().gravar(Data("pendência sintética".utf8), id: "pendencia")
        try copia.publicar(geracao)

        for codigo in ["aceite_pendente", "conta_suspensa", "app_desatualizado", "sem_sessao"] {
            ServidorDaRecusaDaCopia.ajustar(codigo)
            let mac = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes)
            _ = await mac.conta(tela: tela)
            mac.contaMudou(de: nil, para: titular)

            // Nenhuma consulta da tela viu a recusa. Só a carga em segundo plano fala com o serviço.
            var reconhecida = false
            for _ in 0..<80 {
                if case .falha(let recebida, _) = mac.situacao(tela: tela).resultado,
                   recebida == codigo { reconhecida = true; break }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertTrue(reconhecida, codigo)
            ServidorDaRecusaDaCopia.ajustar("sem_internet")
            let semRede = await mac.consultar("tarefasDeHoje", parametros: [:], tela: tela)
            guard case .falha(let naQueda, _) = semRede.resultado else {
                return XCTFail("A queda precisa conservar a recusa")
            }
            XCTAssertEqual(naQueda, codigo)
            mac.contaMudou(de: titular, para: nil)
            XCTAssertNotNil(try copia.abrir(), codigo)
            XCTAssertEqual(copia.pendenciasGuardadas(), 1, codigo)
            let outra = try CopiaPorTitular(
                pasta: pasta, titular: "conta-b",
                chaves: ChavesDaCopia(ler: cofre.ler, abrir: cofre.lerPerguntando, guardar: cofre.guardar,
                                      apagar: cofre.apagar, nomes: cofre.nomes))
            XCTAssertNil(try outra.abrir(), codigo)
            XCTAssertEqual(outra.pendenciasGuardadas(), 0, codigo)

            let reaberto = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes)
            _ = await reaberto.conta(tela: tela)
            reaberto.contaMudou(de: nil, para: titular)
            let bloqueada = await reaberto.responder(.motor(.ler(depois: nil, revisao: nil)), tela: tela)
            guard case .falha(let naAbertura, _) = bloqueada.resultado else {
                return XCTFail("A cópia persistida não pode abrir por baixo da recusa")
            }
            XCTAssertEqual(naAbertura, codigo)

            ServidorDaRecusaDaCopia.ajustar("ok")
            let confirmou = await reaberto.consultar("tarefasDeHoje", parametros: [:], tela: tela)
            guard case .dados = confirmou.resultado else { return XCTFail("O serviço respondeu") }
            let liberada = await reaberto.responder(.motor(.ler(depois: nil, revisao: nil)), tela: tela)
            guard case .dados = liberada.resultado else { return XCTFail("O serviço liberou a cópia") }
            XCTAssertNotNil(try copia.abrir(), codigo)
            XCTAssertEqual(copia.pendenciasGuardadas(), 1, codigo)
            reaberto.contaMudou(de: titular, para: nil)
        }
    }
}

final class TravaDaCopiaTests: XCTestCase {
    /// O serviço sem a rota do lote faz as consultas irem uma a uma: um dado chega antes da recusa.
    @MainActor
    func testNoLoteARecusaValeMesmoDepoisDeUmDado() async throws {
        let (_, mac, pasta, cofre) = try montar()
        ServidorDaRecusaDaCopia.ajustar("ok")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        ServidorDaRecusaDaCopia.roteirizar(["ok", "sem_sessao", "sem_internet"])
        defer { ServidorDaRecusaDaCopia.roteirizar([]) }
        let tres = Array(repeating: ConsultaDaPonte("tarefasDeHoje"), count: 3)
        let respostas = await mac.consultarEmLote(tres, tela: 1)
        XCTAssertEqual(respostas.count, 3)
        for resposta in respostas { conferirRecusa(resposta, "lote: todas seguem a recusa") }

        ServidorDaRecusaDaCopia.roteirizar([])
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        mac.contaMudou(de: "conta-a", para: nil)
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"))
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServidorDaRecusaDaCopia.self]
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao))
        let reaberto = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes)
        _ = await reaberto.conta(tela: 1)
        reaberto.contaMudou(de: nil, para: "conta-a")
        let local = await reaberto.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(local, "reabrir sem rede: a cópia não abre por baixo da recusa")
    }

    // Depois de uma atualização, o Chaveiro nega à versão nova a chave que a anterior criou.

    @MainActor
    func testComInternetAChaveTrancadaApareceEAbrirAChaveResolve() async throws {
        let (copia, mac, _, cofre) = try montar()
        cofre.trancar()
        ServidorDaRecusaDaCopia.ajustar("ok")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")

        let trancada = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(trancada, "trancada: a página precisa saber o motivo", codigo: "copia_trancada_com_fila")
        let antes = try situacao(mac)
        XCTAssertEqual(antes["situacao"] as? String, "chave_bloqueada", "trancada: o aviso vale com internet")
        XCTAssertEqual(antes["pendencias"] as? Int, 1, "trancada: o que espera para sair precisa aparecer")
        XCTAssertEqual(cofre.perguntas, 0, "trancada: o macOS só pergunta depois de um clique")

        _ = await mac.responder(.recuperar, tela: 1)
        XCTAssertEqual(cofre.perguntas, 1, "abrir: uma pergunta por clique")
        let aberta = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        guard case .dados = aberta.resultado else { return XCTFail("abrir: veio \(aberta.resultado)") }
        XCTAssertEqual(try situacao(mac)["situacao"] as? String, "ao_vivo")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1, "abrir: a fila fica")
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testSemNadaNaFilaATrancaDizQueNadaEspera() async throws {
        let (_, mac, _, cofre) = try montar(comFila: false)
        cofre.trancar()
        ServidorDaRecusaDaCopia.ajustar("ok")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")

        let trancada = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(trancada, "sem fila: a página pode salvar direto", codigo: "copia_trancada")
        XCTAssertEqual(try situacao(mac)["pendencias"] as? Int, 0)
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testRecusarOPedidoDoMacDeixaOAvisoEPermiteTentarDeNovo() async throws {
        let (copia, mac, _, cofre) = try montar()
        cofre.trancar()
        cofre.negar(true)
        ServidorDaRecusaDaCopia.ajustar("ok")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        _ = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)

        _ = await mac.responder(.recuperar, tela: 1)
        let recusada = try situacao(mac)
        XCTAssertEqual(recusada["situacao"] as? String, "chave_bloqueada", "recusar: o botão continua")
        XCTAssertEqual(recusada["recusada"] as? Bool, true)
        let trancada = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(trancada, "recusar: segue trancada", codigo: "copia_trancada_com_fila")

        cofre.negar(false)
        _ = await mac.responder(.recuperar, tela: 1)
        XCTAssertEqual(cofre.perguntas, 2)
        XCTAssertEqual(try situacao(mac)["situacao"] as? String, "ao_vivo")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1, "recusar: nada é apagado")
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testFalhaQueNaoEDaTrancaContinuaSendoFalha() async throws {
        let (_, mac, _, cofre) = try montar()
        // O Chaveiro falha por outro motivo: não há clique que resolva como tranca.
        cofre.quebrar()
        ServidorDaRecusaDaCopia.ajustar("ok")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        let resposta = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(resposta, "outra falha: não vira tranca", codigo: "falha_local")
        XCTAssertEqual(try situacao(mac)["situacao"] as? String, "ao_vivo")
        XCTAssertEqual(cofre.perguntas, 0)
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testNaSegundaRecusaOfereceOutraCopiaESoPreparaSeAPessoaAceitar() async throws {
        let oferta = OfertaDeOutraCopia()
        let (copia, mac, _, cofre) = try montar(oferecer: oferta.responder)
        cofre.trancar()
        cofre.negar(true)
        ServidorDaRecusaDaCopia.ajustar("ok")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        _ = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        let chaves = Set(cofre.nomes())

        _ = await mac.responder(.recuperar, tela: 1)
        XCTAssertEqual(oferta.pendencias, [], "primeira recusa: só o aviso fica")
        _ = await mac.responder(.recuperar, tela: 1)
        XCTAssertEqual(oferta.pendencias, [1], "segunda recusa: a oferta diz quanto falta enviar")
        XCTAssertEqual(try situacao(mac)["situacao"] as? String, "chave_bloqueada", "sem aceite, nada muda")
        XCTAssertEqual(Set(cofre.nomes()), chaves, "sem aceite, nenhuma chave é criada ou apagada")

        oferta.aceitar = true
        _ = await mac.responder(.recuperar, tela: 1)
        for _ in 0..<500 where Set(cofre.nomes()) == chaves { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(chaves.isSubset(of: Set(cofre.nomes())), "a chave antiga fica")
        XCTAssertNotEqual(Set(cofre.nomes()), chaves, "aceito, a cópia nova ganha a sua chave")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1, "a fila antiga continua no disco")
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testContinuarAbreAChaveDaCopiaNaMesmaAcao() async throws {
        let (copia, mac, _, cofre) = try montar()
        cofre.trancar()
        ServidorDaRecusaDaCopia.ajustar("ok")
        mac.contaMudou(de: nil, para: "conta-a")

        await mac.destrancarAoContinuar()

        XCTAssertEqual(cofre.perguntas, 1, "um clique, um pedido do macOS")
        _ = await mac.conta(tela: 1)
        let lida = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        guard case .dados = lida.resultado else { return XCTFail("a cópia não abriu: \(lida.resultado)") }
        XCTAssertEqual(try situacao(mac)["situacao"] as? String, "ao_vivo")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testContinuarComAChaveRecusadaDeixaOAviso() async throws {
        let oferta = OfertaDeOutraCopia()
        let (_, mac, _, cofre) = try montar(oferecer: oferta.responder)
        cofre.trancar()
        cofre.negar(true)
        ServidorDaRecusaDaCopia.ajustar("ok")
        mac.contaMudou(de: nil, para: "conta-a")

        await mac.destrancarAoContinuar()
        _ = await mac.conta(tela: 1)

        let depois = try situacao(mac)
        XCTAssertEqual(depois["situacao"] as? String, "chave_bloqueada")
        XCTAssertEqual(depois["recusada"] as? Bool, true)
        XCTAssertEqual(depois["pendencias"] as? Int, 1)
        XCTAssertEqual(oferta.pendencias, [], "uma recusa só não oferece outra cópia")
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testContinuarSemTrancaNaoPerguntaNada() async throws {
        let (_, mac, _, cofre) = try montar()
        ServidorDaRecusaDaCopia.ajustar("ok")
        mac.contaMudou(de: nil, para: "conta-a")

        await mac.destrancarAoContinuar()

        XCTAssertEqual(cofre.perguntas, 0)
        mac.contaMudou(de: "conta-a", para: nil)
    }

    /// O pedido de "Continuar" da janela: a chave da cópia só é pedida quando o acesso estava
    /// trancado e abriu.
    @MainActor
    func testAJanelaPedeAChaveDaCopiaSoDepoisDeDestrancarOAcesso() async throws {
        let casos: [(antes: EstadoDoAcesso, depois: EstadoDoAcesso, pedidos: Int)] = [
            (.trancado, .conectado, 1), (.trancado, .trancado, 0), (.entrada, .conectado, 0),
        ]
        for caso in casos {
            let copia = CopiaQueContaOsCliques()
            let casca = Casca(
                pacote: Pacote(raiz: URL(fileURLWithPath: NSTemporaryDirectory())), servico: ServicoFalso(),
                entrada: EntradaQueDestranca(antes: caso.antes, depois: caso.depois),
                dados: .nonPersistent(), copia: copia, abrirExterno: { _ in })
            _ = await casca.continuar(casca.webView)
            XCTAssertEqual(copia.pedidos, caso.pedidos, "\(caso.antes) para \(caso.depois)")
        }
    }

    @MainActor
    private func situacao(_ mac: CopiaNoMac) throws -> [String: Any] {
        guard case .dados(let dados) = mac.situacao(tela: 1).resultado else {
            XCTFail("situação indisponível")
            return [:]
        }
        return try XCTUnwrap(try JSONSerialization.jsonObject(with: dados) as? [String: Any])
    }

    /// Uma conta com cópia publicada e, salvo pedido em contrário, uma mudança por enviar.
    @MainActor
    private func montar(
        comFila: Bool = true, oferecer: @escaping @MainActor (Int?) async -> Bool = { _ in false }
    ) throws -> (CopiaPorTitular, CopiaNoMac, URL, CofreSinteticoDaCopia) {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: pasta) }
        let cofre = CofreSinteticoDaCopia()
        let sessao = URLSessionConfiguration.ephemeral
        sessao.protocolClasses = [ServidorDaRecusaDaCopia.self]
        let origem = try XCTUnwrap(URL(string: "http://127.0.0.1:3201"), "montagem: endereço")
        let cliente = try XCTUnwrap(ClienteDaAPI(
            configuracao: ConfiguracaoDoServico(endereco: origem, email: "ensaio@exemplo.invalid", senha: "sintetica"),
            versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: sessao), "montagem: cliente")
        let copia = try CopiaPorTitular(
            pasta: pasta, titular: "conta-a",
            chaves: ChavesDaCopia(ler: cofre.ler, abrir: cofre.lerPerguntando, guardar: cofre.guardar,
                                  apagar: cofre.apagar, nomes: cofre.nomes))
        let geracao = try copia.preparar()
        if comFila { try geracao.abrirPendencias().gravar(Data("pendência".utf8), id: "op") }
        // Só uma cópia com a carga conferida pode ser publicada.
        let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
             "epoch":"epoca","snapshot":true,"cursor":"diario","has_more":false,"changes":[]}
            """.utf8))
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: "conta-a", depoisDe: 0)
        XCTAssertNoThrow(try copia.publicar(geracao), "montagem: a cópia não foi publicada")
        let mac = CopiaNoMac(
            cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes, oferecerOutraCopia: oferecer)
        return (copia, mac, pasta, cofre)
    }

    private func conferirRecusa(
        _ resposta: RespostaDoServico, _ motivo: String, codigo: String = "sem_sessao",
        arquivo: StaticString = #filePath, linha: UInt = #line
    ) {
        guard case .falha(codigo, _) = resposta.resultado else {
            return XCTFail("\(motivo): veio \(resposta.resultado)", file: arquivo, line: linha)
        }
    }

    private func noDisco(_ pasta: URL) -> [String] {
        (try? FileManager.default.subpathsOfDirectory(atPath: pasta.path)) ?? ["a pasta não pôde ser lida"]
    }

    @MainActor
    func testPedidosDaCopiaDaTelaAnteriorNaoPassamDepoisDaTroca() async throws {
        ServidorDaRecusaDaCopia.ajustar("ok")
        let (copia, mac, _, _) = try montar()
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        mac.contaMudou(de: "conta-a", para: "conta-b")
        let id = UUID(), ausente = UUID()
        let pedidos: [(PedidoDaCopiaNaPonte, PedidoDaCopiaNaPonte)] = [
            (.ler(leitura: id, pagina: 0), .ler(leitura: ausente, pagina: 0)),
            (.recuperar, .recuperar),
            (.motor(.ler(depois: id.uuidString, revisao: nil)), .motor(.ler(depois: ausente.uuidString, revisao: nil))),
            (.motor(.gravar(revisao: id.uuidString, mudancas: Data("[]".utf8))),
             .motor(.gravar(revisao: ausente.uuidString, mudancas: Data("[]".utf8)))),
            (.motor(.receber(pedido: id.uuidString, cursor: nil)), .motor(.receber(pedido: ausente.uuidString, cursor: nil))),
            (.capaGuardarNativa(id: id, transferencia: id, versao: 1, focoX: 0, focoY: 0),
             .capaGuardarNativa(id: ausente, transferencia: ausente, versao: 1, focoX: 0, focoY: 0)),
        ]
        for (pedido, inexistente) in pedidos {
            let resposta = await mac.responder(pedido, tela: 1)
            let semAlvo = await mac.responder(inexistente, tela: 1)
            conferirRecusa(resposta, "pedido antigo após troca: \(pedido)")
            XCTAssertEqual(resposta.resultado, semAlvo.resultado)
        }
        let situacao = await mac.responder(.situacao, tela: 1)
        guard case .dados(let dado) = situacao.resultado else { return XCTFail("situação indisponível") }
        XCTAssertFalse(String(decoding: dado, as: UTF8.self).contains("conta-a"))
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
        XCTAssertNotNil(try copia.abrir())
    }

    @MainActor
    func testVencidoOPrazoACopiaTravaAteOServicoResponderEAsPendenciasFicam() async throws {
        let (copia, mac, _, _) = try montar()
        XCTAssertNoThrow(try copia.registrarContato(Date(timeIntervalSinceNow: -31 * 86_400)),
                         "prazo: o contato antigo não foi anotado")
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")

        let local = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(local, "prazo: a leitura local precisa travar", codigo: "sem_contato")
        let semRede = await mac.consultar("tarefasDeHoje", parametros: [:], tela: 1)
        conferirRecusa(semRede, "prazo: a consulta sem rede precisa travar", codigo: "sem_contato")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1, "prazo: travar não apaga a fila")

        ServidorDaRecusaDaCopia.ajustar("ok")
        let voltou = await mac.consultar("tarefasDeHoje", parametros: [:], tela: 1)
        guard case .dados = voltou.resultado else {
            return XCTFail("prazo: o serviço respondeu e a trava ficou: \(voltou.resultado)")
        }
        XCTAssertFalse(copia.prazoVenceu(Date()), "prazo: a resposta do serviço recomeça o prazo")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1, "prazo: liberar não mexe na fila")
        mac.contaMudou(de: "conta-a", para: nil)
    }

    @MainActor
    func testMiniaturaLocalSegueAContaAtivaEDeixaDeSerLidaNaSaida() async throws {
        let (copia, mac, _, _) = try montar()
        let geracao = try XCTUnwrap(try copia.abrir())
        let id = UUID()
        try CapaEmCopia(banco: geracao.abrirCopia()).guardar(.init(
            id: id, versao: 2, focoX: 2500, focoY: 7500, tipo: "image/png",
            miniatura: Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==")!))
        try copia.registrarContato(Date())
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        let resposta = await mac.responder(.capaLer, tela: 1)
        guard case .dados(let dados) = resposta.resultado,
              let lido = try JSONSerialization.jsonObject(with: dados) as? [String: Any] else {
            return XCTFail("A miniatura da conta ativa deve estar disponível na cópia.")
        }
        XCTAssertEqual(lido["account"] as? String, "conta-a")
        XCTAssertEqual(lido["image_id"] as? String, id.uuidString.lowercased())
        XCTAssertEqual(lido["focus_x"] as? Int, 2500)
        XCTAssertEqual(lido["type"] as? String, "image/jpeg")
        let miniatura = try XCTUnwrap((lido["bytes"] as? String).flatMap { Data(base64Encoded: $0) })
        XCTAssertLessThanOrEqual(miniatura.count, 128_000)
        mac.contaMudou(de: "conta-a", para: nil)
        let depois = await mac.responder(.capaLer, tela: 1)
        conferirRecusa(depois, "sair: a miniatura não pode continuar disponível")
    }

    @MainActor
    func testAsAreasDesativadasSeLeemSemInternetESaemComAConta() async throws {
        let (copia, mac, _, _) = try montar()
        let geracao = try XCTUnwrap(try copia.abrir())
        try AreasEmCopia(banco: geracao.abrirCopia()).guardar(
            respostaDoServico: Data(#"{"modulos":[{"modulo":"notas","desativado":true}]}"#.utf8))
        try copia.registrarContato(Date())
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        let resposta = await mac.responder(.areasLer, tela: 1)
        guard case .dados(let dados) = resposta.resultado,
              let lido = try JSONSerialization.jsonObject(with: dados) as? [String: Any] else {
            return XCTFail("A lista guardada deve estar disponível sem internet.")
        }
        XCTAssertEqual(lido["desativadas"] as? [String], ["notas"])
        mac.contaMudou(de: "conta-a", para: nil)
        let depois = await mac.responder(.areasLer, tela: 1)
        conferirRecusa(depois, "sair: a lista não pode continuar disponível")
    }

    @MainActor
    func testODesenhoDoMenuSeGuardaESeLeSemInternetESaiComAConta() async throws {
        let (copia, mac, _, _) = try montar()
        _ = try XCTUnwrap(try copia.abrir())
        try copia.registrarContato(Date())
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        let antes = await mac.responder(.menuLer, tela: 1)
        guard case .dados(let vazio) = antes.resultado else {
            return XCTFail("Sem nada guardado, a leitura responde nulo.")
        }
        XCTAssertEqual(vazio, Data("null".utf8))

        let escolha = Data(#"""
        {"format":"borda","menu_shortcuts":["agenda"],"collapsed_groups":[],"summaries":true}
        """#.utf8)
        let guardada = await mac.responder(.menuGuardar(preferencia: escolha), tela: 1)
        guard case .dados = guardada.resultado else { return XCTFail("O desenho devia ser guardado.") }
        let resposta = await mac.responder(.menuLer, tela: 1)
        guard case .dados(let dados) = resposta.resultado,
              let lido = try JSONSerialization.jsonObject(with: dados) as? [String: Any] else {
            return XCTFail("O desenho guardado deve estar disponível sem internet.")
        }
        XCTAssertEqual(lido["format"] as? String, "borda")
        XCTAssertEqual(lido["menu_shortcuts"] as? [String], ["agenda"])

        mac.contaMudou(de: "conta-a", para: nil)
        let depois = await mac.responder(.menuLer, tela: 1)
        conferirRecusa(depois, "sair: o desenho não pode continuar disponível")
    }

    @MainActor
    func testApagarAContaNaoDeixaPastaChaveNemFila() async throws {
        let (copia, mac, pasta, cofre) = try montar()
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        XCTAssertEqual(mac.pendencias(de: "conta-a"), 1, "apagar: a fila montada precisa ser contada antes")
        XCTAssertFalse(cofre.nomes().isEmpty, "apagar: a montagem precisa ter chave")
        XCTAssertFalse(noDisco(pasta).isEmpty, "apagar: a montagem precisa ter arquivo")

        do { try await mac.apagar(de: "conta-a") }
        catch { return XCTFail("apagar: lançou \(error)") }

        XCTAssertEqual(noDisco(pasta), [], "apagar: sobrou no disco")
        XCTAssertEqual(cofre.nomes(), [], "apagar: sobrou chave")
        XCTAssertEqual(copia.pendenciasGuardadas(), 0, "apagar: sobrou fila")
        // A carga pedida antes de apagar ainda vai rodar: ela não recria nada.
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(noDisco(pasta), [], "apagar: a carga em segundo plano recriou arquivo")
        XCTAssertEqual(cofre.nomes(), [], "apagar: a carga em segundo plano recriou chave")
    }

    @MainActor
    func testAparelhoEncerradoADistanciaTravaALeituraPausaOEnvioEGuardaAsPendencias() async throws {
        let (copia, mac, _, _) = try montar()
        ServidorDaRecusaDaCopia.ajustar("sem_sessao")
        _ = await mac.conta(tela: 1)
        mac.contaMudou(de: nil, para: "conta-a")
        var travou = false
        for _ in 0..<500 where !travou {
            if case .falha("sem_sessao", _) = mac.situacao(tela: 1).resultado { travou = true }
            else { try await Task.sleep(for: .milliseconds(10)) }
        }
        XCTAssertTrue(travou, "encerrado: o próximo contato precisa travar")

        // Mesmo sem rede depois disso, continua travado: nada é lido nem enviado.
        ServidorDaRecusaDaCopia.ajustar("sem_internet")
        let local = await mac.responder(.motor(.ler(depois: nil, revisao: nil)), tela: 1)
        conferirRecusa(local, "encerrado: a leitura local precisa continuar travada")
        let envio = await mac.enviar(Data("{}".utf8), tela: 1)
        conferirRecusa(envio, "encerrado: o envio precisa continuar pausado")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1, "encerrado: as pendências ficam")
        mac.contaMudou(de: "conta-a", para: nil)
    }
}

@MainActor
private final class OfertaDeOutraCopia {
    var aceitar = false
    private(set) var pendencias: [Int?] = []
    func responder(_ quantas: Int?) async -> Bool {
        pendencias.append(quantas)
        return aceitar
    }
}

private actor EntradaQueDestranca: PortaDeEntrada {
    private var estado: EstadoDoAcesso
    private let depois: EstadoDoAcesso
    init(antes: EstadoDoAcesso, depois: EstadoDoAcesso) { (estado, self.depois) = (antes, depois) }
    func conta() -> String? { estado == .conectado ? "conta-a" : nil }
    func situacao() -> SituacaoDoAcesso { SituacaoDoAcesso(estado) }
    func entrar() -> SituacaoDoAcesso {
        estado = depois
        return situacao()
    }
    func cancelar() -> SituacaoDoAcesso { situacao() }
    func contaGuardada() -> String? { conta() }
    func encerrarNoServico() -> Bool { false }
    func sair() {}
}

@MainActor
private final class CopiaQueContaOsCliques: CopiaNaCasca {
    private(set) var pedidos = 0
    func contaMudou(de anterior: String?, para nova: String?) {}
    func pendencias(de titular: String) -> Int? { 0 }
    func apagar(de titular: String) async throws {}
    func situacao(tela: Int) -> RespostaDoServico { RespostaDoServico(.dados(Data("null".utf8))) }
    func responder(_ pedido: PedidoDaCopiaNaPonte, tela: Int) async -> RespostaDoServico { situacao(tela: tela) }
    func destrancarAoContinuar() async { pedidos += 1 }
}

final class CofreSinteticoDaCopia: Cofre, @unchecked Sendable {
    private let trava = NSLock()
    private var itens: [String: Data] = [:]
    private var trancado = false
    private var negando = false
    private var quebrado = false
    private var vezesPerguntado = 0

    /// Como o Chaveiro diante de uma versão nova do app: o que já existe só abre perguntando.
    func trancar() { trava.withLock { trancado = true } }
    /// O Chaveiro indisponível, que não é recusa de acesso.
    func quebrar() { trava.withLock { quebrado = true } }
    /// A pessoa responde "Negar" no pedido do macOS.
    func negar(_ valor: Bool) { trava.withLock { negando = valor } }
    var perguntas: Int { trava.withLock { vezesPerguntado } }

    func ler(_ nome: String) throws -> Data? {
        try trava.withLock {
            if quebrado, itens[nome] != nil { throw FalhaDoChaveiro(status: errSecNotAvailable) }
            if trancado, itens[nome] != nil { throw FalhaDoChaveiro(status: errSecInteractionNotAllowed) }
            return itens[nome]
        }
    }
    func lerPerguntando(_ nome: String) throws -> Data? {
        try trava.withLock {
            guard trancado else { return itens[nome] }
            vezesPerguntado += 1
            if negando { throw FalhaDoChaveiro(status: errSecUserCanceled) }
            return itens[nome]
        }
    }
    func guardar(_ dados: Data, em nome: String) { trava.withLock { itens[nome] = dados } }
    func apagar(_ nome: String) { _ = trava.withLock { itens.removeValue(forKey: nome) } }
    func nomes() -> [String] { trava.withLock { Array(itens.keys) } }
}

private final class ServidorDaRecusaDaCopia: URLProtocol, @unchecked Sendable {
    private static let trava = NSLock()
    private nonisolated(unsafe) static var codigo = "ok"

    static func ajustar(_ valor: String) { trava.withLock { codigo = valor } }

    /// Uma resposta por consulta, em ordem; com roteiro, não há lote nem nova entrada.
    private nonisolated(unsafe) static var roteiro: [String] = []
    private nonisolated(unsafe) static var roteirizado = false
    static func roteirizar(_ passos: [String]) {
        trava.withLock { (roteiro, roteirizado) = (passos, !passos.isEmpty) }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url else { return }
        let codigo = Self.trava.withLock { Self.codigo }
        let caminho = url.path
        if codigo == "sem_internet", caminho != "/api/entrar" {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        var passo: String?
        let roteirizado = Self.trava.withLock {
            if caminho.hasPrefix("/api/v1/consultas/"), !Self.roteiro.isEmpty { passo = Self.roteiro.removeFirst() }
            return Self.roteirizado
        }
        if passo == "sem_internet" {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let status: Int
        let texto: String
        if roteirizado, caminho == "/api/v1/lote-de-consultas" {
            status = 404
            texto = #"{"error":{"code":"nao_encontrado","message":"Recurso não encontrado."}}"#
        } else if roteirizado, passo == "sem_sessao" || caminho == "/api/entrar" {
            status = 401
            texto = #"{"error":{"code":"sem_sessao","message":"Entre de novo para continuar."}}"#
        } else if caminho == "/api/entrar" {
            status = 200
            texto = #"{"data":{"ok":true,"conta":"conta-a"}}"#
        } else if caminho == "/api/v1/sync/recebimento" && codigo != "ok" {
            status = codigo == "app_desatualizado" ? 426 : 403
            texto = #"{"error":{"code":"\#(codigo)","message":"Resposta sintética"}}"#
        } else {
            status = 200
            texto = #"{"data":{"abertas":0,"concluidas":0,"fuso":"America/Sao_Paulo","hoje":"2026-12-26","tarefas":[]}}"#
        }
        guard let resposta = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: [:])
        else { return }
        client?.urlProtocol(self, didReceive: resposta, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(texto.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
