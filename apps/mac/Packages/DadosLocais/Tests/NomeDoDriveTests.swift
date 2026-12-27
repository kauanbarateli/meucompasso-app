import Foundation
import XCTest

@testable import DadosLocais

final class NomeDoDriveTests: XCTestCase {
    func testNomeDeArquivoImpoeExtensaoEEliminaSeparadoresEControles() {
        XCTAssertEqual(NomeDoDrive.sugerir("x.command", tipo: .pdf), "x.pdf")
        XCTAssertEqual(NomeDoDrive.sugerir("..", tipo: .png), "Arquivo.png")
        XCTAssertEqual(NomeDoDrive.sugerir("ação", tipo: .jpeg), "ação.jpg")
        let nome = NomeDoDrive.sugerir("../teste\\:a\u{202e}.command", tipo: .pdf)
        XCTAssertFalse(nome.hasPrefix("."))
        XCTAssertFalse(nome.contains { "/\\:\u{202e}".contains($0) })
        XCTAssertTrue(NomeDoDrive.aceita(nome, tipo: .pdf))
        XCTAssertFalse(NomeDoDrive.aceita("x.command", tipo: .pdf))
        XCTAssertFalse(NomeDoDrive.aceita("x.png", tipo: .pdf))
    }

    func testNomeComPontosEVariantesQueOPainelDevolve() {
        XCTAssertEqual(NomeDoDrive.sugerir("Contrato 12.2026", tipo: .pdf), "Contrato 12.2026.pdf")
        XCTAssertEqual(NomeDoDrive.sugerir("Relatório v1.2", tipo: .pdf), "Relatório v1.2.pdf")
        XCTAssertEqual(NomeDoDrive.sugerir("ação".decomposedStringWithCanonicalMapping, tipo: .pdf), "ação.pdf")
        XCTAssertTrue(NomeDoDrive.aceita("ação".decomposedStringWithCanonicalMapping + ".pdf", tipo: .pdf))
        XCTAssertTrue(NomeDoDrive.aceita("foto.jpeg", tipo: .jpeg))
        XCTAssertTrue(NomeDoDrive.aceita("foto.JPG", tipo: .jpeg))
        XCTAssertTrue(NomeDoDrive.aceita("Fatura.PDF", tipo: .pdf))
        XCTAssertTrue(NomeDoDrive.aceita("Família 👨‍👩‍👧.pdf", tipo: .pdf))
    }

    func testNomeSemLinhaSemCaractereNaoAtribuidoESoComLetraVisivel() {
        XCTAssertEqual(NomeDoDrive.sugerir("a\u{2028}\u{2029}\u{0378}b", tipo: .pdf), "ab.pdf")
        for invisivel in ["\u{3164}", "\u{FFA0}", "\u{34F}", "\u{FE0F}", "\u{2800}", "\u{115F}\u{1160}"] {
            XCTAssertEqual(NomeDoDrive.sugerir(invisivel, tipo: .pdf), "Arquivo.pdf")
            XCTAssertFalse(NomeDoDrive.aceita(invisivel + ".pdf", tipo: .pdf))
        }
    }

    func testNomeLongoCortaPorBytesSemPartirUmCaractere() {
        let nome = NomeDoDrive.sugerir(String(repeating: "🧠", count: 150), tipo: .png)
        XCTAssertLessThanOrEqual(nome.utf8.count, 200)
        XCTAssertEqual(nome, String(repeating: "🧠", count: 49) + ".png")
        XCTAssertTrue(NomeDoDrive.aceita(nome, tipo: .png))
    }

    func testArquivoComumConservaExtensoesEditaveisSemLiberarExecutaveis() {
        XCTAssertEqual(NomeDoDrive.sugerir("relatorio.docx", tipo: .zip), "relatorio.docx")
        XCTAssertTrue(NomeDoDrive.aceita("relatorio.xlsx", tipo: .zip))
        XCTAssertTrue(NomeDoDrive.aceita("apresentacao.pptx", tipo: .zip))
        XCTAssertFalse(NomeDoDrive.aceita("malicioso.command", tipo: .zip))
        XCTAssertEqual(NomeDoDrive.sugerir("malicioso.command", tipo: .binario), "malicioso.bin")
        XCTAssertTrue(TipoDoDrive.zip.reconhece(Data([0x50, 0x4b, 0x03, 0x04])))
        XCTAssertFalse(TipoDoDrive.zip.reconhece(Data("texto".utf8)))
        XCTAssertTrue(TipoDoDrive.binario.reconhece(Data("texto".utf8)))
    }

    func testTipoConferidoDistingueAsTresAssinaturas() {
        XCTAssertTrue(TipoDoDrive.pdf.reconhece(Data("%PDF-1.7".utf8)))
        XCTAssertTrue(TipoDoDrive.jpeg.reconhece(Data([0xff, 0xd8, 0xff, 0xe0])))
        XCTAssertTrue(TipoDoDrive.png.reconhece(Data([137, 80, 78, 71, 13, 10, 26, 10])))
        XCTAssertFalse(TipoDoDrive.png.reconhece(Data("%PDF-1.7".utf8)))
        XCTAssertFalse(TipoDoDrive.jpeg.reconhece(Data([0xff, 0xd8])))
    }

    func testNaoSubstituiArquivoCriadoDepoisDaSelecao() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let origem = pasta.appendingPathComponent("conferido")
        let destino = pasta.appendingPathComponent("arquivo.pdf")
        let escolha = try QuarentenaDoDrive.guardarDestino(destino)
        let anterior = Data("criado por outro processo".utf8)
        try anterior.write(to: destino)
        try Data("conferido do Drive".utf8).write(to: origem)
        XCTAssertThrowsError(try QuarentenaDoDrive.salvar(origem, em: destino,
            substituir: escolha.existe, escolha: escolha))
        XCTAssertEqual(try Data(contentsOf: destino), anterior)
    }

    func testMarcaALeituraFinalECobreSubstituicao() throws {
        let pasta = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: pasta, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: pasta) }
        let origem = pasta.appendingPathComponent("conferido")
        try Data("sintetico".utf8).write(to: origem)
        let destino = pasta.appendingPathComponent("arquivo.pdf")
        try QuarentenaDoDrive.salvar(origem, em: destino, substituir: false)
        XCTAssertTrue(try QuarentenaDoDrive.marcado(destino))
        XCTAssertEqual(try Data(contentsOf: destino), Data("sintetico".utf8))

        try Data("novo".utf8).write(to: origem)
        XCTAssertThrowsError(try QuarentenaDoDrive.salvar(origem, em: destino, substituir: false))
        XCTAssertEqual(try Data(contentsOf: destino), Data("sintetico".utf8))

        try QuarentenaDoDrive.salvar(origem, em: destino, substituir: true)
        XCTAssertTrue(try QuarentenaDoDrive.marcado(destino))
        XCTAssertEqual(try Data(contentsOf: destino), Data("novo".utf8))
    }
}
