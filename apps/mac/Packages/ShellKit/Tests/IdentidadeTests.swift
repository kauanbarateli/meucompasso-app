import Foundation
import ShellKit
import XCTest

/// Estes valores não mudam nunca mais: com outro, o macOS trata o app como outro, e a pessoa
/// perde permissões e o acesso aos dados. Se um deles precisar mudar, pare e pergunte.
final class IdentidadeTests: XCTestCase {
    func testOsIdentificadoresSaoOsDeSempre() {
        XCTAssertEqual(Identidade.identificador, "br.organizacaopessoal.mac")
        XCTAssertEqual(Identidade.esquemaDeLinks, "organizacao-pessoal")
        XCTAssertEqual(Identidade.pastaDeDados, "organizacao-pessoal")
        XCTAssertEqual(Identidade.servicoDoChaveiro, "br.organizacaopessoal.mac.sessao")
        XCTAssertEqual(Identidade.esquemaDoPacote, "pacote")
        XCTAssertEqual(Identidade.hostDoPacote, "app")
    }

    func testACompilacaoUsaOsMesmos() throws {
        let arquivo = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../../identidade.json").standardized
        let lido = try XCTUnwrap(
            try JSONSerialization.jsonObject(with: Data(contentsOf: arquivo)) as? [String: String])
        XCTAssertEqual(lido["identificador"], Identidade.identificador)
        XCTAssertEqual(lido["esquemaDeLinks"], Identidade.esquemaDeLinks)
        XCTAssertEqual(lido["pastaDeDados"], Identidade.pastaDeDados)
        XCTAssertEqual(lido["servicoDoChaveiro"], Identidade.servicoDoChaveiro)
        XCTAssertEqual(lido["esquemaDoPacote"], Identidade.esquemaDoPacote)
        XCTAssertEqual(lido["hostDoPacote"], Identidade.hostDoPacote)
    }

    func testEnsaioETesteNaoDividemDadosComOAppDeVerdade() {
        XCTAssertEqual(
            Identidade.servicoDoChaveiro(para: Identidade.identificador), Identidade.servicoDoChaveiro)
        XCTAssertEqual(
            Identidade.servicoDoChaveiro(para: "br.organizacaopessoal.mac.teste"),
            "br.organizacaopessoal.mac.teste.sessao")
        XCTAssertEqual(Identidade.pasta(para: "br.organizacaopessoal.mac"), "organizacao-pessoal")
        XCTAssertEqual(
            Identidade.pasta(para: "br.organizacaopessoal.mac.ensaio"), "organizacao-pessoal-ensaio")
        XCTAssertEqual(
            Identidade.pasta(para: "br.organizacaopessoal.mac.teste"), "organizacao-pessoal-teste")
    }
}
