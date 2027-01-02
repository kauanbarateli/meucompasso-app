import Foundation
import XCTest
@testable import ShellKit

final class PhotoRequestTests: XCTestCase {
    private func example() throws -> [String: Any] {
        let root = (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let bytes = try Data(contentsOf: root.appendingPathComponent("contracts/ponte-mac/v1/fotos-local.json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
    }

    func testLocalOnlyAndClosedFields() throws {
        let request = try example()
        let owner = try XCTUnwrap(UUID(uuidString: "11111111-1111-4111-8111-111111111111"))
        let selection = try XCTUnwrap(UUID(uuidString: "22222222-2222-4222-8222-222222222222"))
        let parsed = try PhotoRequest(request)
        XCTAssertEqual(parsed.slot, .project(owner))
        XCTAssertEqual(parsed.action, .crop(selection, PhotoCrop(x: 0.125, y: 0.1, width: 0.75, height: 0.8)))
        if case .success = Ponte.ler(request) { XCTFail("Pedido disponível no app conectado") }
        let invalid: [String: Any] = [
            "contract": "outro", "type": "notas", "action": "abrir", "purpose": "foto_perfil",
            "owner_id": NSNull(), "selection_id": "../fora", "url": "file:///teste",
            "path": "/a.jpg", "bytes": "AA==", "x": true, "y": -1, "width": Double.nan, "height": 1,
        ]
        for (field, value) in invalid {
            var bad = request
            bad[field] = value
            XCTAssertThrowsError(try PhotoRequest(bad), field)
        }
        for field in request.keys {
            var bad = request
            bad.removeValue(forKey: field)
            XCTAssertThrowsError(try PhotoRequest(bad), field)
        }
    }

    func testReadAndRemovalRequireExactOwnerAndPrevious() throws {
        var fields: [String: Any] = ["contract": Ponte.contrato, "type": "fotos", "action": "ler",
                                     "purpose": "capa_painel", "owner_id": NSNull()]
        XCTAssertEqual(try PhotoRequest(fields).slot, .panel)
        fields["action"] = "remover"
        XCTAssertThrowsError(try PhotoRequest(fields))
        fields["previous_id"] = NSNull()
        XCTAssertThrowsError(try PhotoRequest(fields))
        let id = UUID()
        fields["previous_id"] = id.uuidString.lowercased()
        XCTAssertEqual(try PhotoRequest(fields).action, .remove(id))
        fields["purpose"] = "capa_livro"
        XCTAssertThrowsError(try PhotoRequest(fields))
        fields["owner_id"] = id.uuidString.lowercased()
        XCTAssertEqual(try PhotoRequest(fields).slot, .book(id))
    }

    func testPhotoURL() throws {
        let id = UUID()
        let key = id.uuidString.lowercased()
        let path = "/api/v1/fotos/" + key
        let valid = "pacote://app" + path
        XCTAssertEqual(RotaDaCapa.localPhoto(try XCTUnwrap(URL(string: valid))), id)
        for raw in [valid + "?a", valid + "#b", valid + "/", "pacote://app:8" + path,
                    "https://app" + path, "pacote://a@app" + path, "pacote://app/api/v1/fotos/%31" + String(key.dropFirst()),
                    "pacote://app/api/v1/capas/8", "pacote://app/api/v1/fotos/../local.key"] {
            XCTAssertNil(RotaDaCapa.localPhoto(try XCTUnwrap(URL(string: String(raw)))))
        }
    }
}
