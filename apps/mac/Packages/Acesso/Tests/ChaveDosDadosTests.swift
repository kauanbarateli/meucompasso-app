import Acesso
import CryptoKit
import Foundation
import XCTest

final class ChaveDosDadosTests: XCTestCase {
    func testChaveiroRealReabreAChaveSinteticaNoServicoDosDados() throws {
        let id = "local.mc02-03.ensaio.\(UUID().uuidString)"
        let dados = Chaveiro(servico: id + ".dados")
        let sessao = Chaveiro(servico: id + ".sessao")
        let nome = "conta-sintetica"
        let chave = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        defer { try? dados.apagar(nome) }
        XCTAssertNil(try dados.ler(nome))
        try dados.guardar(chave, em: nome)
        XCTAssertEqual(try Chaveiro(servico: id + ".dados").ler(nome), chave)
        XCTAssertNil(try sessao.ler(nome))
        try dados.apagar(nome)
        XCTAssertNil(try dados.ler(nome))
    }
}
