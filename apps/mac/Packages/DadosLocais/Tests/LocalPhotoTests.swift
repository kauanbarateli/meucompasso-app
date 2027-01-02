import CoreGraphics
import Foundation
import ImageIO
import ShellKit
import SQLite3
import XCTest
@testable import DadosLocais

final class LocalPhotoTests: XCTestCase {
    private func sample() throws -> URL {
        let canvas = try XCTUnwrap(CGContext(data: nil, width: 1600, height: 1200, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        canvas.setFillColor(CGColor(red: 0.2, green: 0.3, blue: 0.6, alpha: 1))
        canvas.fill(CGRect(x: 0, y: 0, width: 1600, height: 1200))
        let source = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
        let writer = try XCTUnwrap(CGImageDestinationCreateWithURL(source as CFURL, "public.jpeg" as CFString, 1, nil))
        let image = try XCTUnwrap(canvas.makeImage())
        CGImageDestinationAddImage(writer, image, [kCGImagePropertyExifDictionary:
            [kCGImagePropertyExifUserComment: "comentario-sintetico"]] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(writer))
        return source
    }

    private func crop(width: Double = 1, height: Double = 1) throws -> PhotoCrop {
        let request = try PhotoRequest(["contract": Ponte.contrato, "type": "fotos", "purpose": "foto_perfil",
            "owner_id": NSNull(), "action": "recortar", "selection_id": UUID().uuidString.lowercased(),
            "x": 0, "y": 0, "width": width, "height": height])
        guard case .crop(_, let crop) = request.action else { throw PhotoIssue.invalid }
        return crop
    }

    func testDimensionsMetadataAndOriginal() throws {
        let url = try sample()
        let original = try Data(contentsOf: url)
        let cases: [(PhotoSlot, Int, Int)] = [(.profile, 1024, 1024), (.panel, 1600, 1200),
                                               (.project(UUID()), 1000, 800), (.book(UUID()), 800, 1200)]
        for (slot, width, height) in cases {
            let selection = try PhotoSelection(url: url, slot: slot)
            let photo = try selection.crop(crop(width: slot == .profile ? 0.75 : 1))
            let source = try XCTUnwrap(CGImageSourceCreateWithData(photo.data as CFData, nil))
            let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
            XCTAssertEqual(image.width, width)
            XCTAssertEqual(image.height, height)
            XCTAssertNil(photo.data.range(of: Data("comentario-sintetico".utf8)))
            let preview = try XCTUnwrap(JSONSerialization.jsonObject(with: selection.preview()) as? [String: Any])
            XCTAssertEqual(Set(preview.keys), ["id", "width", "height", "thumbnail"])
            XCTAssertLessThanOrEqual(try XCTUnwrap(preview["thumbnail"] as? String).utf8.count, 170_691)
        }
        XCTAssertThrowsError(try PhotoSelection(url: url, slot: .profile).crop(crop()))
        XCTAssertThrowsError(try PhotoSelection(url: url, slot: .panel).crop(crop(width: 0.5)))
        XCTAssertEqual(try Data(contentsOf: url), original)
    }

    func testRejectsAliasFolderAndFakeJPEG() throws {
        let root = FileManager.default.temporaryDirectory
        let file = root.appendingPathComponent(UUID().uuidString + ".jpg")
        try Data("sintética".utf8).write(to: file)
        let link = root.appendingPathComponent(UUID().uuidString + ".jpg")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: sample())
        for url in [file, root, link] {
            XCTAssertThrowsError(try PhotoSelection(url: url, slot: .profile))
        }
    }

    func testEncryptedAtomicChangeAndOwnerIsolation() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let db = try LocalDatabase(directory: root)
        let owner = UUID()
        let slot = PhotoSlot.project(owner)
        let url = try sample()
        let selection = try PhotoSelection(url: url, slot: slot)
        let first = try selection.crop(crop())
        let second = try selection.crop(crop(width: 0.5))
        try db.replacePhoto(slot, previous: nil, with: first)
        XCTAssertEqual(try db.photoID(slot), first.id)
        XCTAssertNil(try db.photoID(.book(owner)))
        XCTAssertNil(try db.photoID(.project(UUID())))
        let file = root.appendingPathComponent("local.sqlite")
        XCTAssertNil(try Data(contentsOf: file).range(of: first.data.prefix(200)))
        let page = try db.read(after: nil, revision: nil)
        XCTAssertNil(page.range(of: Data(first.id.uuidString.lowercased().utf8)))
        XCTAssertThrowsError(try db.replacePhoto(slot, previous: nil, with: second))
        XCTAssertThrowsError(try db.replacePhoto(.book(owner), previous: first.id, with: nil))

        // Interrompe o último DELETE, depois de inserir os bytes e trocar a referência.
        var other: OpaquePointer?
        XCTAssertEqual(sqlite3_open(file.path, &other), SQLITE_OK)
        defer { sqlite3_close(other) }
        XCTAssertEqual(sqlite3_exec(other, """
            CREATE TRIGGER stop_delete BEFORE DELETE ON local_photos
            BEGIN SELECT RAISE(ABORT, 'teste'); END;
            """, nil, nil, nil), SQLITE_OK)
        XCTAssertThrowsError(try db.replacePhoto(slot, previous: first.id, with: second))
        XCTAssertThrowsError(try db.replacePhoto(slot, previous: first.id, with: nil))
        let reopened = try LocalDatabase(directory: root)
        XCTAssertEqual(try reopened.photoID(slot), first.id)
        XCTAssertEqual(try reopened.photoBytes(first.id), first.data)
        XCTAssertNil(try reopened.photoBytes(second.id))
        XCTAssertEqual(sqlite3_exec(other, "DROP TRIGGER stop_delete", nil, nil, nil), SQLITE_OK)
        try reopened.replacePhoto(slot, previous: first.id, with: second)
        XCTAssertNil(try db.photoBytes(first.id))
        XCTAssertThrowsError(try db.replacePhoto(slot, previous: first.id, with: nil))
        XCTAssertEqual(try db.photoBytes(second.id), second.data)
        try db.replacePhoto(slot, previous: second.id, with: nil)
        XCTAssertNil(try db.photoID(slot))
        XCTAssertNil(try db.photoBytes(second.id))
    }
}
