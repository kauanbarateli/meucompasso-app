import Foundation
import XCTest

@testable import DadosLocais

final class SaidaEmAndamentoTests: XCTestCase {
    func testAMarcaSobreviveAoFechamentoESaiSoQuandoConcluida() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: pasta) }
        XCTAssertNil(SaidaEmAndamento(pasta: pasta).pendente())

        try SaidaEmAndamento(pasta: pasta).anotar("conta-a", confirmadas: 3, apagando: false)
        XCTAssertEqual(
            SaidaEmAndamento(pasta: pasta).pendente(),
            SaidaEmAndamento.Pendente(titular: "conta-a", confirmadas: 3, apagando: false))
        try SaidaEmAndamento(pasta: pasta).anotar("conta-a", confirmadas: nil, apagando: true)
        XCTAssertEqual(
            SaidaEmAndamento(pasta: pasta).pendente(),
            SaidaEmAndamento.Pendente(titular: "conta-a", confirmadas: nil, apagando: true))

        try SaidaEmAndamento(pasta: pasta).concluir()
        try SaidaEmAndamento(pasta: pasta).concluir()
        XCTAssertNil(SaidaEmAndamento(pasta: pasta).pendente())

        try SaidaEmAndamento(pasta: pasta).anotar(nil, confirmadas: 0, apagando: false)
        let semConta = try XCTUnwrap(SaidaEmAndamento(pasta: pasta).pendente())
        XCTAssertNil(semConta.titular)

        // Sem número legível, nada vale como confirmado.
        try Data("conta-a".utf8).write(to: pasta.appendingPathComponent("saida-em-andamento"))
        XCTAssertEqual(
            SaidaEmAndamento(pasta: pasta).pendente(),
            SaidaEmAndamento.Pendente(titular: "conta-a", confirmadas: nil, apagando: false))
    }
}
