@testable import DadosLocais
import Foundation
import XCTest

/// O app de antes recebe do serviço novo a foto do livro e o aviso dos valores à vista.
final class FotoDoLivroNoAppDeAntesTests: XCTestCase {
    private let id = "01990000-0000-7000-8000-000000000005"
    private let foto = "01990000-0000-7000-8000-000000000042"

    func testLeituraAtualAceitaAFotoESemElaSegueComoAntes() throws {
        let consulta = try XCTUnwrap(RespostaDoContrato.consultas["leituraAtual"])
        let livro: [String: Any] = [
            "id": id, "version": 3, "title": "Marés", "author": NSNull(), "edition": NSNull(),
            "page_count": 120, "cover_id": NSNull(), "capa": NSNull(), "photo_id": foto, "pending_photo_id": NSNull(),
            "progresso": ["pagina": NSNull(), "percentual": NSNull(), "minutos": 0, "lido": false],
        ]
        let lida = try XCTUnwrap(consulta.ler(["livro": livro, "fuso": "America/Sao_Paulo"]) as? [String: Any])
        let recebido = try XCTUnwrap(lida["livro"] as? [String: Any])
        XCTAssertEqual(recebido["title"] as? String, "Marés")
        XCTAssertNil(recebido["photo_id"])
        XCTAssertNil(recebido["pending_photo_id"])
    }

    func testSessaoDeLeituraAceitaAFoto() throws {
        let consulta = try XCTUnwrap(RespostaDoContrato.consultas["sessaoDeLeitura"])
        let sessao: [String: Any] = [
            "id": id, "version": 1, "work_id": id, "title": "Marés", "author": NSNull(), "page_count": 120,
            "page": 0, "cover_id": NSNull(), "capa": NSNull(), "photo_id": foto, "status": "andando",
            "accumulated_ms": 0, "started_at": "2026-12-31T14:00:00.000Z",
        ]
        let lida = try XCTUnwrap(consulta.ler(["sessao": sessao, "agora": "2026-12-31T14:00:01.000Z"]) as? [String: Any])
        let recebida = try XCTUnwrap(lida["sessao"] as? [String: Any])
        XCTAssertEqual(recebida["title"] as? String, "Marés")
        XCTAssertNil(recebida["photo_id"])
    }
}
