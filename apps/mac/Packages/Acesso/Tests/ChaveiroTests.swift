import Acesso
import Foundation
import Security
import XCTest

/// O adaptador de verdade, no Chaveiro de quem roda, com um serviço descartável. O adaptador
/// desliga o diálogo do Chaveiro: se o macOS quisesse perguntar algo, o teste falharia.
final class ChaveiroTests: XCTestCase {
    private let servico = "br.organizacaopessoal.mac.testes-swift.\(UUID().uuidString).sessao"

    override func setUp() { SecKeychainSetUserInteractionAllowed(false) }

    override func tearDown() {
        let chaveiro = Chaveiro(servico: servico)
        try? chaveiro.apagar("acesso")
        SecKeychainSetUserInteractionAllowed(true)
    }

    /// Ao abrir, o app nunca faz o macOS pedir senha. O item não existe: nada aqui abre diálogo.
    func testNasceSemPoderAbrirDialogoEVoltaASemDialogoDepoisDePerguntar() throws {
        SecKeychainSetUserInteractionAllowed(true)

        let chaveiro = Chaveiro(servico: servico)

        XCTAssertFalse(podeAbrirDialogo())
        XCTAssertNil(try chaveiro.lerPerguntando("acesso"))
        XCTAssertFalse(podeAbrirDialogo())
    }

    private func podeAbrirDialogo() -> Bool {
        var estado = DarwinBoolean(true)
        SecKeychainGetUserInteractionAllowed(&estado)
        return estado.boolValue
    }

    func testGuardaLeTrocaEApaga() throws {
        let chaveiro = Chaveiro(servico: servico)
        XCTAssertNil(try chaveiro.ler("acesso"))
        XCTAssertTrue(try chaveiro.nomes().isEmpty)
        let outro = Chaveiro(servico: servico + ".outro")
        try outro.guardar(Data("outro-sintetico".utf8), em: "outro")
        defer { try? outro.apagar("outro") }

        try chaveiro.guardar(Data("primeiro-sintetico".utf8), em: "acesso")
        try chaveiro.guardar(Data("segundo-sintetico".utf8), em: "acesso")

        XCTAssertEqual(try Chaveiro(servico: servico).ler("acesso"), Data("segundo-sintetico".utf8))
        XCTAssertNil(try Chaveiro(servico: servico + ".outro").ler("acesso"), "cada app tem o seu")
        try chaveiro.apagar("acesso")
        XCTAssertNil(try chaveiro.ler("acesso"))
        XCTAssertNoThrow(try chaveiro.apagar("acesso"))
        XCTAssertTrue(try chaveiro.nomes().isEmpty)
    }
}
