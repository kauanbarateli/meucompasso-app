import Foundation
import ShellKit
import XCTest

/// Os formatos longos do app, no tamanho em que o motor antigo interrompia ou desistiria.
final class ExpressaoTests: XCTestCase {
    func testTextoLongoValidoPassaEUmAMaisERecusado() {
        let regra = #"[\s\S]{1,100000}"#
        XCTAssertTrue(Expressao.casa(String(repeating: "x", count: 100_000), regra))
        XCTAssertTrue(Expressao.casa("linha\noutra\n", regra))
        XCTAssertFalse(Expressao.casa(String(repeating: "x", count: 100_001), regra))
        XCTAssertFalse(Expressao.casa("", regra))
    }

    /// Como no TypeScript sem `u`: um caractere fora do plano básico conta por dois.
    func testOTamanhoContaEmUTF16() {
        let regra = #"[\s\S]{1,2000}"#
        XCTAssertTrue(Expressao.casa(String(repeating: "😀", count: 1_000), regra))
        XCTAssertFalse(Expressao.casa(String(repeating: "😀", count: 1_001), regra))
    }

    func testRepeticaoGrandeEntreOutrosTrechos() {
        let foto = "[A-Za-z0-9+/]{1,349998}={0,2}"
        let cheia = String(repeating: "A", count: 349_998)
        XCTAssertTrue(Expressao.casa(cheia + "==", foto))
        XCTAssertFalse(Expressao.casa(cheia + "A", foto))
        XCTAssertFalse(Expressao.casa(cheia + "===", foto))

        let envelope = "A[Q-Za-f][A-Za-z0-9_-]{378,43728}"
        for (quantos, passa) in [(377, false), (378, true), (43_728, true), (43_729, false)] {
            XCTAssertEqual(Expressao.casa("AQ" + String(repeating: "b", count: quantos), envelope), passa, "\(quantos)")
        }
    }

    func testOFimDoTextoEExato() {
        XCTAssertTrue(Expressao.casa("abc", "[a-z]{1,40}"))
        XCTAssertFalse(Expressao.casa("abc\n", "[a-z]{1,40}"))
        XCTAssertFalse(Expressao.casa("abc\n", "[a-z]{1,2000}"))
        XCTAssertFalse(Expressao.casa("abc\n", #"\A[a-z]+\z"#))
    }

    func testExpressaoInvalidaRecusa() {
        XCTAssertFalse(Expressao.casa("a", "(a"))
    }
}
