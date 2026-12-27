@testable import DadosLocais
import Foundation
import XCTest

final class CriacaoDaCopiaTests: XCTestCase {
    func testRetomaDiretorioVazioDaInterrupcaoAntesDoMarcador() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        _ = try copia.preparar()
        let marcador = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo")
        let antes = try Data(contentsOf: marcador)
        let chaves = itens
        try FileManager.default.removeItem(at: marcador)

        let retomada = try copia.preparar()
        XCTAssertEqual(try Data(contentsOf: marcador), antes)
        XCTAssertEqual(itens, chaves)
        XCTAssertEqual(try retomada.abrirCopia().ler().registros.count, 0)
    }

    func testRetomaMarcadorComChaveAntesDaCriacaoDoDiretorio() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        var itens: [String: Data] = [:]
        let copia = try CopiaPorTitular(pasta: pasta, titular: "a", chaves: ChavesDaCopia(
            ler: { itens[$0] }, abrir: { itens[$0] }, guardar: { itens[$1] = $0 },
            apagar: { itens.removeValue(forKey: $0) }, nomes: { Array(itens.keys) }))
        _ = try copia.preparar()
        let marcador = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/em-preparo")
        let id = try String(contentsOf: marcador, encoding: .utf8)
        let diretorio = pasta.appendingPathComponent(CopiaPorTitular.nomeDaPasta("a") + "/\(id)")
        let chaves = itens
        try FileManager.default.removeItem(at: diretorio)

        let retomada = try copia.preparar()
        XCTAssertTrue(FileManager.default.fileExists(atPath: diretorio.path))
        XCTAssertEqual(try String(contentsOf: marcador, encoding: .utf8), id)
        XCTAssertEqual(itens, chaves)
        XCTAssertEqual(try retomada.abrirCopia().ler().registros.count, 0)
    }
}
