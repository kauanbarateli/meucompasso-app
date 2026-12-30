@testable import DadosLocais
import Foundation
import XCTest

final class CopiaPorTitularTests: XCTestCase {
    private enum Recusa: Error { case chaveiro }

    func testOCaminhoNaoLevaOIdentificadorEACopiaAntigaVemJunto() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) })
        let nova = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        try nova.preparar().abrirPendencias().gravar(Data("pendência".utf8), id: "op")
        let nomes = try FileManager.default.subpathsOfDirectory(atPath: pasta.path)
        XCTAssertFalse(nomes.contains { $0.contains("conta-a") })

        // Como uma versão anterior deixou: a pasta com o identificador no nome.
        let antiga = pasta.appendingPathComponent("conta-a")
        try FileManager.default.moveItem(
            at: pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("conta-a")), to: antiga)
        let reaberta = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)

        XCTAssertFalse(FileManager.default.fileExists(atPath: antiga.path))
        XCTAssertEqual(reaberta.pendenciasGuardadas(), 1)
    }

    func testOPrazoSemContatoContaPeloMaiorInstanteVisto() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        let (dia, inicio) = (TimeInterval(86_400), Date(timeIntervalSince1970: 1_800_000_000))

        XCTAssertFalse(copia.prazoVenceu(inicio), "sem anotação, começa agora")
        _ = try copia.preparar()
        XCTAssertFalse(copia.prazoVenceu(inicio + 29 * dia))
        XCTAssertTrue(copia.prazoVenceu(inicio + 30 * dia))
        XCTAssertTrue(copia.prazoVenceu(inicio + dia), "o relógio voltar não devolve o prazo")
        try copia.registrarContato(inicio + dia)
        XCTAssertFalse(copia.prazoVenceu(inicio + 2 * dia))
        XCTAssertEqual(copia.vencimentoDoContato(inicio + 2 * dia), inicio + 31 * dia)

        try Data("x".utf8).write(to: pasta
            .appendingPathComponent(CopiaPorTitular.nomeDaPasta("conta-a"))
            .appendingPathComponent("contato"))
        XCTAssertTrue(copia.prazoVenceu(inicio + 2 * dia))
        XCTAssertNil(copia.vencimentoDoContato(inicio + 2 * dia))
    }

    @MainActor
    func testChaveBloqueadaPreservaAChaveEAsPendencias() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        var bloqueado = false
        let chaves = ChavesDaCopia(
            ler: {
                if bloqueado && itens[$0] != nil { throw Recusa.chaveiro }
                return itens[$0]
            },
            abrir: { itens[$0] },
            guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }
        )
        let copia = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        let original = try copia.preparar()
        let dado = Data("pendência da conta a".utf8)
        try original.abrirPendencias().gravar(dado, id: "pendencia")
        try escreverCopia(original, titular: copia.titular, titulo: "controle")
        try copia.publicar(original)
        let chavesOriginais = itens

        bloqueado = true
        XCTAssertThrowsError(try copia.abrir())
        XCTAssertThrowsError(try copia.preparar())
        let preparo = PreparoDaCopia(copia: copia, esperar: { _ in XCTFail("Chaveiro bloqueado não pede recarga") }) { _ in
            RecebimentoDaConta(titular: nil, resposta: .falha(codigo: "sem_internet"))
        }
        do {
            _ = try await preparo.sincronizar(recuperando: true)
            XCTFail("A falha do Chaveiro precisa chegar ao chamador")
        } catch Recusa.chaveiro {}
        XCTAssertEqual(itens, chavesOriginais)
        XCTAssertEqual(try copia.abrir(perguntando: true)?.abrirPendencias().ler().registros.first?.dados, dado)
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
    }

    func testChaveAusentePreservaArquivoIlegivelAoPublicarNovaGeracao() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }
        )
        let copia = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        let original = try copia.preparar()
        try original.abrirPendencias().gravar(Data("pendência sem rede".utf8), id: "pendencia")
        try escreverCopia(original, titular: copia.titular, titulo: "antiga")
        try copia.publicar(original)
        itens.removeAll()

        XCTAssertThrowsError(try copia.preparar()) {
            guard case FalhaDaCopia.chaveAusente(1) = $0 else { return XCTFail("Esperava uma pendência") }
        }
        XCTAssertTrue(itens.isEmpty)
        let nova = try copia.preparar(recuperando: true)
        try escreverCopia(nova, titular: copia.titular, titulo: "nova")
        let reaberta = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        let retomada = try reaberta.preparar()
        XCTAssertEqual(try ArmazemDaCopia(banco: retomada.abrirCopia()).ler().tarefas.first?.fields?.title, "nova")
        XCTAssertThrowsError(try copia.abrir(), "a geração antiga só sai após publicar")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
        try copia.publicar(nova)

        let publicada = try XCTUnwrap(try copia.abrir())
        XCTAssertEqual(try ArmazemDaCopia(banco: publicada.abrirCopia()).ler().tarefas.first?.fields?.title, "nova")
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
        XCTAssertEqual(try original.abrirPendencias().ler().registros.map(\.id), ["pendencia"])
        XCTAssertFalse(try copia.sair { $0 == 0 })
        XCTAssertEqual(copia.pendenciasGuardadas(), 1)
        XCTAssertTrue(try copia.sair { $0 == 1 })
        XCTAssertTrue(itens.isEmpty)
    }

    @MainActor
    func testExclusaoDoServicoRemoveOFusoSoDaContaExcluida() async throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let fuso = Data("America/Sao_Paulo".utf8)
        var itens = ["fuso.conta-a": fuso, "fuso.conta-b": fuso]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }
        )
        let copia = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        let original = try copia.preparar()
        try escreverCopia(original, titular: copia.titular, titulo: "original")
        try copia.publicar(original)
        let preparo = PreparoDaCopia(copia: copia) { _ in
            RecebimentoDaConta(titular: "conta-a", resposta: .falha(codigo: "conta_excluida"))
        }
        let resultado = try await preparo.sincronizar()
        XCTAssertEqual(resultado, .interrompida(codigo: "conta_excluida"))
        XCTAssertEqual(itens, ["fuso.conta-b": fuso])
    }

    func testPublicacaoRecolheSoAGeracaoSemPendencias() throws {
        for caso in ["vazia", "pendente", "ilegível", "interrompida"] {
            let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: pasta) }
            var itens: [String: Data] = [:]
            var falhaDaChave = false
            let chaves = ChavesDaCopia(
                ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
                apagar: { nome in
                    if falhaDaChave { throw Recusa.chaveiro }
                    itens.removeValue(forKey: nome)
                }, nomes: { Array(itens.keys) }
            )
            let copia = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
            let anterior = try copia.preparar()
            try escreverCopia(anterior, titular: copia.titular, titulo: "anterior")
            try copia.publicar(anterior)
            let chave = try XCTUnwrap(itens.keys.first)
            let geracao = String(chave.dropFirst("conta-a.".count))
            let diretorio = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("conta-a")).appendingPathComponent(geracao)
            let arquivo = diretorio.appendingPathComponent("pendencias.sqlite")
            if caso == "pendente" {
                try anterior.abrirPendencias().gravar(Data("pendência".utf8), id: "local")
            } else if caso == "ilegível" {
                try Data("arquivo sintético danificado".utf8).write(to: arquivo)
            }
            let nova = try copia.preparar(recuperando: true)
            try escreverCopia(nova, titular: copia.titular, titulo: "nova")
            falhaDaChave = caso == "interrompida"
            try copia.publicar(nova)

            let guardaAnterior = caso == "pendente" || caso == "ilegível"
            XCTAssertEqual(FileManager.default.fileExists(atPath: diretorio.path), guardaAnterior, caso)
            XCTAssertEqual(itens[chave] != nil, guardaAnterior || falhaDaChave, caso)
            falhaDaChave = false
            let reaberta = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
            let ativa = try XCTUnwrap(reaberta.abrir())
            XCTAssertEqual(try ArmazemDaCopia(banco: ativa.abrirCopia()).ler().tarefas.first?.fields?.title, "nova")
            XCTAssertEqual(itens[chave] != nil, guardaAnterior, caso)
            if caso == "pendente" {
                XCTAssertEqual(try anterior.abrirPendencias().ler().registros.count, 1)
            }
        }
    }

    func testPreparoSubstituidoEsperaOChaveiroLiberarAExclusao() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        var recusada: String?
        let chaves = ChavesDaCopia(
            ler: {
                if $0 == recusada { throw FalhaAoLerChaveDaCopia.acessoRecusado }
                return itens[$0]
            },
            abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: {
                if $0 == recusada { throw Recusa.chaveiro }
                itens.removeValue(forKey: $0)
            },
            nomes: { Array(itens.keys) })
        let copia = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        _ = try copia.preparar()
        let chave = try XCTUnwrap(itens.keys.first)
        let diretorio = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("conta-a"))
            .appendingPathComponent(String(chave.dropFirst("conta-a.".count)))
        recusada = chave

        let nova = try copia.preparar(recuperando: true)
        try escreverCopia(nova, titular: copia.titular, titulo: "conferida")
        try copia.publicar(nova)
        XCTAssertTrue(FileManager.default.fileExists(atPath: diretorio.path))
        XCTAssertNotNil(itens[chave])

        recusada = nil
        let reaberta = try CopiaPorTitular(pasta: pasta, titular: "conta-a", chaves: chaves)
        XCTAssertNotNil(try reaberta.abrir())
        XCTAssertFalse(FileManager.default.fileExists(atPath: diretorio.path))
        XCTAssertNil(itens[chave])
    }

    private func escreverCopia(_ geracao: GeracaoDaCopia, titular: String, titulo: String) throws {
        let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
            {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
             "epoch":"epoca","snapshot":true,"cursor":"diario","has_more":false,"changes":[{"type":"tarefa",
             "entity_id":"01990000-0000-7000-8000-000000000021","version":1,"operation":"upsert",
             "fields":{"title":"\(titulo)","description":"","due_on":null,"status":"open","completed_at":null}}]}
            """.utf8))
        try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: titular, depoisDe: 0)
    }
}
