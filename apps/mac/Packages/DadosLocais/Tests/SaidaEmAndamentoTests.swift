import Foundation
import XCTest

@testable import DadosLocais

final class SaidaEmAndamentoTests: XCTestCase {
    func testAMarcaSobreviveAoFechamentoESaiSoQuandoConcluida() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        XCTAssertNil(SaidaEmAndamento(pasta: pasta).pendente())

        try SaidaEmAndamento(pasta: pasta).anotar("conta-a")
        XCTAssertEqual(SaidaEmAndamento(pasta: pasta).pendente()?.titular, "conta-a")

        try SaidaEmAndamento(pasta: pasta).concluir()
        try SaidaEmAndamento(pasta: pasta).concluir()
        XCTAssertNil(SaidaEmAndamento(pasta: pasta).pendente())

        try SaidaEmAndamento(pasta: pasta).anotar(nil)
        let semConta = try XCTUnwrap(SaidaEmAndamento(pasta: pasta).pendente())
        XCTAssertNil(semConta.titular)
    }
}
