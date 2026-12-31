import Foundation
import XCTest

@testable import DadosLocais

/// Voltar de versão com dados locais.
final class FormatoDosDadosTests: XCTestCase {
    private var pasta = URL(fileURLWithPath: "/")

    override func setUpWithError() throws {
        pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    override func tearDownWithError() throws { try? FileManager.default.removeItem(at: pasta) }

    private var marca: URL { pasta.appendingPathComponent("formato-dos-dados") }

    private func retrato() throws -> [String: Data] {
        var lido: [String: Data] = [:]
        let tudo = try XCTUnwrap(FileManager.default.enumerator(atPath: pasta.path))
        for caso in tudo {
            let nome = try XCTUnwrap(caso as? String)
            if let dados = try? Data(contentsOf: pasta.appendingPathComponent(nome)) { lido[nome] = dados }
        }
        return lido
    }

    func testPastaNovaGravaOFormatoEAbreDeNovo() throws {
        XCTAssertTrue(FormatoDosDados.abrir(pasta))
        XCTAssertEqual(try String(contentsOf: marca, encoding: .utf8), "\(FormatoDosDados.atual)\n")
        XCTAssertTrue(FormatoDosDados.abrir(pasta))
    }

    func testAVersaoNovaSobeAMarcaEAAnteriorRecusaSemApagarNada() throws {
        XCTAssertTrue(FormatoDosDados.abrir(pasta, formato: 1))
        try Data("pendência sintética".utf8).write(to: pasta.appendingPathComponent("fila"))
        XCTAssertTrue(FormatoDosDados.abrir(pasta, formato: 2))
        let antes = try retrato()
        XCTAssertFalse(FormatoDosDados.abrir(pasta, formato: 1))
        XCTAssertEqual(try retrato(), antes)
    }

    func testMarcaQueNaoSeLeRecusa() throws {
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: true)
        try Data("não é número".utf8).write(to: marca)
        XCTAssertFalse(FormatoDosDados.abrir(pasta))
        XCTAssertEqual(try String(contentsOf: marca, encoding: .utf8), "não é número")
    }

    /// A anterior abre os mesmos dados: enquanto o formato não muda, a volta não perde a fila.
    func testNoMesmoFormatoAVersaoAnteriorLeAsMesmasPendencias() throws {
        XCTAssertTrue(FormatoDosDados.abrir(pasta))
        var itens: [String: Data] = [:]
        let chaves = ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) })
        let copias = pasta.appendingPathComponent("copias", isDirectory: true)
        let fila = try CopiaPorTitular(pasta: copias, titular: "conta-a", chaves: chaves).preparar().abrirPendencias()
        try fila.gravar(Data("uma".utf8), id: "p1")
        try fila.gravar(Data("duas".utf8), id: "p2")

        XCTAssertTrue(FormatoDosDados.abrir(pasta))
        XCTAssertEqual(
            try CopiaPorTitular(pasta: copias, titular: "conta-a", chaves: chaves).pendenciasGuardadas(), 2)
    }
}
