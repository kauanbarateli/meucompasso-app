import CoreGraphics
import Foundation
import ImageIO
import XCTest
@testable import DadosLocais

final class ImagemParaRecorteTests: XCTestCase {
    private func imagem(largura: Int, altura: Int) throws -> Data {
        let contexto = try XCTUnwrap(CGContext(data: nil, width: largura, height: altura,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        contexto.setFillColor(CGColor(red: 0.8, green: 0.2, blue: 0.3, alpha: 1))
        contexto.fill(CGRect(x: 0, y: 0, width: largura, height: altura))
        let imagem = try XCTUnwrap(contexto.makeImage())
        let dados = NSMutableData()
        let destino = try XCTUnwrap(CGImageDestinationCreateWithData(dados as CFMutableData, "public.jpeg" as CFString, 1, nil))
        CGImageDestinationAddImage(destino, imagem, [kCGImagePropertyExifDictionary: [kCGImagePropertyExifUserComment: "privado"]] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destino))
        return dados as Data
    }

    func testMiniaturaLimitadaSemMetadadosERecortesDeProporcoesDiferentes() throws {
        let preparada = try ImagemParaRecorte(dados: imagem(largura: 1200, altura: 800))
        XCTAssertLessThanOrEqual(preparada.miniatura.count, 128_000)
        let miniatura = try XCTUnwrap(CGImageSourceCreateWithData(preparada.miniatura as CFData, nil))
        let propriedades = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(miniatura, 0, nil) as? [CFString: Any])
        XCTAssertNil(propriedades[kCGImagePropertyExifDictionary])
        XCTAssertLessThanOrEqual(propriedades[kCGImagePropertyPixelWidth] as? Int ?? 9999, 512)
        let quadrado = try preparada.recortar(x: 0, y: 0, largura: 0.5, altura: 0.75)
        let largo = try preparada.recortar(x: 0, y: 0, largura: 1, altura: 0.5)
        for (dados, largura, altura) in [(quadrado, 600, 600), (largo, 1200, 400)] {
            let origem = try XCTUnwrap(CGImageSourceCreateWithData(dados as CFData, nil))
            let props = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(origem, 0, nil) as? [CFString: Any])
            XCTAssertEqual(props[kCGImagePropertyPixelWidth] as? Int, largura)
            XCTAssertEqual(props[kCGImagePropertyPixelHeight] as? Int, altura)
            XCTAssertNil(props[kCGImagePropertyExifDictionary])
        }
    }

    func testRecusaTipoInvalidoECoordenadasForaDaImagem() throws {
        XCTAssertThrowsError(try ImagemParaRecorte(dados: Data("nao e imagem".utf8)))
        let preparada = try ImagemParaRecorte(dados: imagem(largura: 20, altura: 20))
        for x in [-0.1, 1.0, Double.nan, Double.infinity] {
            XCTAssertThrowsError(try preparada.recortar(x: x, y: 0, largura: 0.5, altura: 0.5))
        }
        XCTAssertThrowsError(try preparada.recortar(x: 0.8, y: 0, largura: 0.5, altura: 1))
        XCTAssertThrowsError(try preparada.recortar(x: 0, y: 0, largura: 0, altura: 1))
    }
}
