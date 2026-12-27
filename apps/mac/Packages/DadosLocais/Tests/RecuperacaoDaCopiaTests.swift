@testable import DadosLocais
import Foundation
import SQLite3
import XCTest

final class RecuperacaoDaCopiaTests: XCTestCase {
    @MainActor
    func testBancoParcialDanificadoRefazSemTocarNaPublicacaoNemNaFila() async throws {
        for publicada in [false, true] {
            let dados = try montar(publicada: publicada)
            defer { try? FileManager.default.removeItem(at: dados.pasta) }
            let copia = dados.diretorio.appendingPathComponent("copia.sqlite")
            let banco = try dados.copia.preparar().abrirCopia()
            let armazem = ArmazemDaCopia(banco: banco)
            if publicada { try armazem.reiniciarCarga(depoisDe: armazem.marcos().paginas) }
            let parcial = try pagina("parcial", mais: true, quantidade: 400)
            try armazem.gravar(parcial, titular: "a", depoisDe: armazem.marcos().paginas)
            let marcos = try armazem.marcos()
            let prefixo = try XCTUnwrap(marcos.emPreparo).uuidString + "/"
            var arquivo = try Data(contentsOf: copia)
            let tamanho = Int(arquivo[16]) * 256 + Int(arquivo[17])
            let alvo = try XCTUnwrap(stride(from: tamanho, to: arquivo.count, by: tamanho).first { inicio in
                let pagina = arquivo[inicio..<(inicio + tamanho)]
                return pagina.first == 0x0d && pagina.range(of: Data(prefixo.utf8)) != nil
                    && pagina.range(of: Data("estado".utf8)) == nil
                    && (marcos.vigente.map { pagina.range(of: Data($0.uuidString.utf8)) == nil } ?? true)
            })
            arquivo[alvo] = 0xff
            try arquivo.write(to: copia)

            try await conferirRecuperacao(dados, copiaAntes: arquivo)
        }
    }

    @MainActor
    func testReparoQueNaoEUmBancoRecomecaSemTocarNaPublicacaoNemNaFila() async throws {
        let dados = try montar(publicada: true)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        let copia = dados.diretorio.appendingPathComponent("copia.sqlite")
        try Data("Reparo ilegível".utf8).write(to: dados.diretorio.appendingPathComponent("reparo.sqlite"))
        try await conferirRecuperacao(dados, copiaAntes: Data(contentsOf: copia))
    }

    @MainActor
    func testReparoSemPermissaoConservaOsArquivosEPropagaFalha() async throws {
        let dados = try montar(publicada: true)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        let copia = dados.diretorio.appendingPathComponent("copia.sqlite")
        let antes = try Data(contentsOf: copia)
        let reparo = dados.diretorio.appendingPathComponent("reparo.sqlite")
        let parcial = Data("Parcial sintética".utf8)
        try parcial.write(to: reparo)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: reparo.path)
        let preparo = PreparoDaCopia(copia: dados.copia, esperar: { _ in XCTFail("Permissão não pede recarga") }) {
            XCTFail("O reparo precisa abrir antes do recebimento")
            return $0.respostaSintetica(.falha(codigo: "sem_internet"))
        }

        do {
            _ = try await preparo.sincronizar()
            XCTFail("A falha de permissão precisa chegar ao chamador")
        } catch FalhaDoBancoLocal.sqlite(let codigo) {
            XCTAssertEqual(codigo & 0xff, SQLITE_CANTOPEN)
        } catch let falha as CocoaError {
            XCTAssertTrue([.fileReadNoPermission, .fileWriteNoPermission, .fileWriteVolumeReadOnly].contains(falha.code))
        }

        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: reparo.path)
        XCTAssertEqual(try Data(contentsOf: reparo), parcial)
        XCTAssertEqual(try Data(contentsOf: copia), antes)
        XCTAssertEqual(try Data(contentsOf: dados.fila), dados.filaAntes)
    }

    @MainActor
    func testApontadorParcialVazioOuIlegivelRecuperaComESemPublicacao() async throws {
        for publicada in [false, true] {
            for apontador in [Data(), Data([0xff]), Data("inválido".utf8)] {
                let dados = try montar(publicada: publicada)
                defer { try? FileManager.default.removeItem(at: dados.pasta) }
                let copia = dados.diretorio.appendingPathComponent("copia.sqlite")
                if !publicada {
                    let armazem = ArmazemDaCopia(banco: try dados.copia.preparar().abrirCopia())
                    _ = try armazem.gravar(pagina("parcial", mais: true), titular: "a", depoisDe: 0)
                }
                try apontador.write(to: dados.pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo"))
                try await conferirRecuperacao(dados, copiaAntes: Data(contentsOf: copia))
            }
        }
    }

    @MainActor
    func testCursorVencidoAdiaTresVezesEDevolveFalhaConhecida() async throws {
        let dados = try montar(publicada: false)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        var pedidos: [String?] = []
        var esperas: [Duration] = []
        let parcial = try pagina("parcial", mais: true)
        let preparo = PreparoDaCopia(copia: dados.copia, esperar: { esperas.append($0) }) { pedido in
            pedidos.append(pedido.cursor)
            if pedidos.count > 10 { return pedido.respostaSintetica(.falha(codigo: "limite_da_prova")) }
            return pedido.respostaSintetica(pedido.cursor == nil ? .pagina(parcial) : .cursorVencido(epoca: "epoca"))
        }

        let resultado = try await preparo.sincronizar()
        XCTAssertEqual(resultado, .interrompida(codigo: "sem_resposta"))
        XCTAssertEqual(pedidos, [nil, "parcial", nil, "parcial", nil, "parcial", nil, "parcial"])
        XCTAssertEqual(esperas, [.milliseconds(100), .milliseconds(200), .milliseconds(400)])
        XCTAssertEqual(try Data(contentsOf: dados.fila), dados.filaAntes)
    }

    @MainActor
    func testSairDuranteCadaEsperaCancelaEPermiteEntrarDoZero() async throws {
        enum Espera: CaseIterable { case arquivo, apontador, cursor, resposta, chave }
        let final = try pagina("nova", mais: false)
        let diario = try pagina("nova", mais: false, snapshot: false)
        for ponto in Espera.allCases {
            let dados = try montar(publicada: true)
            defer { try? FileManager.default.removeItem(at: dados.pasta) }
            let titular = dados.pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a"))
            if ponto == .arquivo {
                try Data("Cópia ilegível".utf8).write(to: dados.diretorio.appendingPathComponent("copia.sqlite"))
            } else if ponto == .apontador {
                try Data().write(to: titular.appendingPathComponent("em-preparo"))
            } else if ponto == .chave {
                dados.perderChaves()
            }
            var pedidos = 0
            var esperas = 0
            let interrompido = PreparoDaCopia(copia: dados.copia, esperar: { _ in
                esperas += 1
                XCTAssertTrue(try dados.copia.sair { _ in true })
            }) { pedido in
                pedidos += 1
                if ponto == .resposta || ponto == .chave {
                    XCTAssertEqual(try? dados.copia.sair { _ in true }, true)
                    let resposta: RespostaDaCopia = ponto == .resposta ? .pagina(diario) : .falha(codigo: "conta_excluida")
                    return pedido.respostaSintetica(resposta)
                }
                return pedido.respostaSintetica(.cursorVencido(epoca: "epoca"))
            }
            let resultado = try await interrompido.sincronizar()
            XCTAssertEqual(resultado, .interrompida(codigo: "cancelada"), "\(ponto)")
            XCTAssertEqual(pedidos, ponto == .cursor || ponto == .resposta || ponto == .chave ? 1 : 0, "\(ponto)")
            XCTAssertEqual(esperas, ponto == .resposta || ponto == .chave ? 0 : 1, "\(ponto)")
            XCTAssertFalse(FileManager.default.fileExists(atPath: titular.path), "\(ponto)")

            var cursores: [String?] = []
            let entrada = PreparoDaCopia(copia: dados.copia) { pedido in
                cursores.append(pedido.cursor)
                return pedido.respostaSintetica(.pagina(pedido.cursor == nil ? final : diario))
            }
            let voltou = try await entrada.sincronizar()
            XCTAssertEqual(voltou, .pronta)
            XCTAssertEqual(cursores, [nil, "nova"])
        }
    }

    @MainActor
    func testRespostaDeAntesDaSaidaNaoApagaNovaGeracaoDoMesmoTitular() async throws {
        let dados = try montar(publicada: true)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        let final = try pagina("nova", mais: false)
        let preparo = PreparoDaCopia(copia: dados.copia) { pedido in
            do {
                XCTAssertTrue(try dados.copia.sair { _ in true })
                let nova = try dados.copia.preparar()
                let armazem = ArmazemDaCopia(banco: try nova.abrirCopia())
                try armazem.gravar(final, titular: "a", depoisDe: 0)
                try dados.copia.publicar(nova)
            } catch { XCTFail("Falhou ao montar a nova entrada: \(error)") }
            return pedido.respostaSintetica(.falha(codigo: "conta_excluida"))
        }
        let resultado = try await preparo.sincronizar()
        XCTAssertEqual(resultado, .interrompida(codigo: "cancelada"))
        XCTAssertEqual(try preparo.ler()?.estado.cursor, "nova")
    }

    @MainActor
    func testCargaComCursorSempreNovoOuAlternadoParaERetomaDoPontoGravado() async throws {
        for alternando in [false, true] {
            let dados = try montar(publicada: false)
            defer { try? FileManager.default.removeItem(at: dados.pasta) }
            var pedidos = 0
            let preparo = PreparoDaCopia(copia: dados.copia) { pedido in
                pedidos += 1
                guard pedidos < 60 else { return pedido.respostaSintetica(.falha(codigo: "limite_da_prova")) }
                let cursor = String(alternando ? pedidos % 2 : pedidos)
                return pedido.respostaSintetica(.pagina(try! self.pagina(cursor, mais: true, quantidade: 0)))
            }
            let resultado = try await preparo.sincronizar()
            XCTAssertEqual(resultado, .interrompida(codigo: "limite_da_carga"))
            XCTAssertEqual(pedidos, 48)
            XCTAssertNil(try preparo.ler())
            XCTAssertEqual(try Data(contentsOf: dados.fila), dados.filaAntes)

            let final = try pagina("final", mais: false)
            let diario = try pagina("final", mais: false, snapshot: false)
            var cursores: [String?] = []
            let retomada = PreparoDaCopia(copia: dados.copia) { pedido in
                cursores.append(pedido.cursor)
                return pedido.respostaSintetica(.pagina(pedido.cursor == "final" ? diario : final))
            }
            let pronta = try await retomada.sincronizar()
            XCTAssertEqual(pronta, .pronta)
            XCTAssertEqual(cursores, [alternando ? "0" : "48", "final"])
        }
    }

    @MainActor
    func testChavePerdidaEApontadorVazioAceitamRecuperacaoExplicita() async throws {
        let dados = try montar(publicada: true)
        defer { try? FileManager.default.removeItem(at: dados.pasta) }
        dados.perderChaves()
        let parcial = try pagina("parcial", mais: true)
        let interrompida = PreparoDaCopia(copia: dados.copia) { pedido in
            pedido.respostaSintetica(pedido.cursor == nil ? .pagina(parcial) : .falha(codigo: "sem_internet"))
        }
        let aposPerderChave = try await interrompida.sincronizar(recuperando: true)
        XCTAssertEqual(aposPerderChave, .interrompida(codigo: "sem_internet"))
        try Data().write(to: dados.pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo"))
        let final = try pagina("nova", mais: false)
        let preparo = PreparoDaCopia(copia: dados.copia, esperar: { _ in }) { pedido in
            pedido.respostaSintetica(.pagina(final))
        }
        do {
            _ = try await preparo.sincronizar()
            XCTFail("A recuperação da chave exige escolha explícita")
        } catch FalhaDaCopia.chaveAusente(pendencias: 1) {}
        let pronta = try await preparo.sincronizar(recuperando: true)
        XCTAssertEqual(pronta, .pronta)
        XCTAssertEqual(dados.copia.pendenciasGuardadas(), 1)
        XCTAssertEqual(try Data(contentsOf: dados.fila), dados.filaAntes)
    }

    func testSairApagaChaveGuardadaAntesDoApontadorSoDoTitular() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        enum Interrupcao: Error { case antesDoApontador }
        let outroNome = "a-vizinha." + UUID().uuidString
        let outraChave = Data(repeating: 3, count: 32)
        let alheias = [outroNome: outraChave, "a.preferencias": outraChave]
        var itens = alheias
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] },
            guardar: { dado, nome in itens[nome] = dado; throw Interrupcao.antesDoApontador },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        XCTAssertThrowsError(try copia.preparar())
        XCTAssertEqual(itens.count, alheias.count + 1)
        XCTAssertFalse(FileManager.default.fileExists(atPath: pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo").path))
        XCTAssertTrue(try copia.sair { $0 == 0 })
        XCTAssertEqual(itens, alheias)
    }

    private struct Arquivos {
        let pasta: URL
        let copia: CopiaPorTitular
        let diretorio: URL
        let fila: URL
        let filaAntes: Data
        let perderChaves: () -> Void
    }

    private func montar(publicada: Bool) throws -> Arquivos {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        let geracao = try copia.preparar()
        if publicada {
            let armazem = ArmazemDaCopia(banco: try geracao.abrirCopia())
            try armazem.gravar(pagina("publicada", mais: false), titular: "a", depoisDe: 0)
            try copia.publicar(geracao)
        }
        try geracao.abrirPendencias().gravar(Data("Pendência sintética".utf8), id: "op")
        let id = try String(contentsOf: pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo"), encoding: .utf8)
        let diretorio = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a")).appendingPathComponent(id)
        let fila = diretorio.appendingPathComponent("pendencias.sqlite")
        return Arquivos(pasta: pasta, copia: copia, diretorio: diretorio, fila: fila,
                        filaAntes: try Data(contentsOf: fila), perderChaves: { itens.removeAll() })
    }

    @MainActor
    private func conferirRecuperacao(_ dados: Arquivos, copiaAntes: Data) async throws {
        var esperas: [Duration] = []
        var pedidos: [String?] = []
        let copia = dados.diretorio.appendingPathComponent("copia.sqlite")
        let offline = PreparoDaCopia(copia: dados.copia, esperar: { esperas.append($0) }) { pedido in
            pedidos.append(pedido.cursor)
            return RecebimentoDaConta(titular: nil, resposta: .falha(codigo: "sem_internet"))
        }
        let interrompida = try await offline.sincronizar()
        XCTAssertEqual(interrompida, .interrompida(codigo: "sem_internet"))
        XCTAssertEqual(pedidos, [nil])
        XCTAssertEqual(esperas, [.milliseconds(100)])
        XCTAssertEqual(try Data(contentsOf: copia), copiaAntes)
        XCTAssertEqual(try Data(contentsOf: dados.fila), dados.filaAntes)
        let nova = try pagina("nova", mais: false, quantidade: 2)
        let preparo = PreparoDaCopia(copia: dados.copia) { pedido in pedido.respostaSintetica(.pagina(nova)) }
        let pronta = try await preparo.sincronizar()
        XCTAssertEqual(pronta, .pronta)
        XCTAssertEqual(try preparo.ler()?.tarefas.count, 2)
        XCTAssertEqual(try Data(contentsOf: dados.fila), dados.filaAntes)
    }

    private func pagina(_ cursor: String, mais: Bool, quantidade: Int = 1, snapshot: Bool = true) throws -> PaginaDaCopia {
        let tarefas = (0..<quantidade).map { numero in
            let id = "01990000-0000-7000-8000-" + String(format: "%012d", numero)
            return """
                {"type":"tarefa","entity_id":"\(id)","version":1,"operation":"upsert","fields":{
                "title":"Tarefa sintética","description":"","due_on":null,"status":"open","completed_at":null}}
                """
        }.joined(separator: ",")
        return try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
             "epoch":"epoca","snapshot":\(snapshot),"cursor":"\(cursor)","has_more":\(mais),"changes":[\(tarefas)]}
            """.utf8))
    }
}
