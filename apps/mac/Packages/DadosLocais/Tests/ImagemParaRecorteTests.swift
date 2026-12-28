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

    private func conferirSemMetadadosOriginais(_ propriedades: [CFString: Any], file: StaticString = #filePath, line: UInt = #line) {
        // ImageIO sintetiza dimensões e espaço de cor a partir dos novos pixels.
        let exif = propriedades[kCGImagePropertyExifDictionary] as? [CFString: Any] ?? [:]
        let permitidos: Set<CFString> = [kCGImagePropertyExifPixelXDimension, kCGImagePropertyExifPixelYDimension,
                                         kCGImagePropertyExifColorSpace]
        XCTAssertTrue(Set(exif.keys).isSubset(of: permitidos), "EXIF original permaneceu", file: file, line: line)
        XCTAssertNil(propriedades[kCGImagePropertyGPSDictionary], file: file, line: line)
        XCTAssertNil(propriedades[kCGImagePropertyIPTCDictionary], file: file, line: line)
    }

    func testMiniaturaLimitadaSemMetadadosERecortesDeProporcoesDiferentes() throws {
        let original = try imagem(largura: 1200, altura: 800)
        let fonte = try XCTUnwrap(CGImageSourceCreateWithData(original as CFData, nil))
        let antes = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(fonte, 0, nil) as? [CFString: Any])
        let exif = try XCTUnwrap(antes[kCGImagePropertyExifDictionary] as? [CFString: Any])
        XCTAssertEqual(exif[kCGImagePropertyExifUserComment] as? String, "privado")
        let preparada = try ImagemParaRecorte(dados: original)
        XCTAssertLessThanOrEqual(preparada.miniatura.count, 128_000)
        let miniatura = try XCTUnwrap(CGImageSourceCreateWithData(preparada.miniatura as CFData, nil))
        let propriedades = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(miniatura, 0, nil) as? [CFString: Any])
        conferirSemMetadadosOriginais(propriedades)
        XCTAssertLessThanOrEqual(propriedades[kCGImagePropertyPixelWidth] as? Int ?? 9999, 512)
        let quadrado = try preparada.recortar(x: 0, y: 0, largura: 0.5, altura: 0.75)
        let largo = try preparada.recortar(x: 0, y: 0, largura: 1, altura: 0.5)
        for (dados, largura, altura) in [(quadrado, 600, 600), (largo, 1200, 400)] {
            let origem = try XCTUnwrap(CGImageSourceCreateWithData(dados as CFData, nil))
            let props = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(origem, 0, nil) as? [CFString: Any])
            XCTAssertEqual(props[kCGImagePropertyPixelWidth] as? Int, largura)
            XCTAssertEqual(props[kCGImagePropertyPixelHeight] as? Int, altura)
            conferirSemMetadadosOriginais(props)
        }
    }

    /// PNG com a metade esquerda pintada e a direita transparente, como um logotipo.
    private func imagemTransparente() throws -> Data {
        let contexto = try XCTUnwrap(CGContext(data: nil, width: 1000, height: 800,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        contexto.setFillColor(CGColor(red: 0.8, green: 0.2, blue: 0.3, alpha: 1))
        contexto.fill(CGRect(x: 0, y: 0, width: 500, height: 800))
        let imagem = try XCTUnwrap(contexto.makeImage())
        let dados = NSMutableData()
        let destino = try XCTUnwrap(CGImageDestinationCreateWithData(dados as CFMutableData, "public.png" as CFString, 1, nil))
        CGImageDestinationAddImage(destino, imagem, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destino))
        return dados as Data
    }

    /// Alfa do canto superior direito, e o tipo do arquivo.
    private func canto(_ dados: Data) throws -> (tipo: String, alfa: UInt8) {
        let origem = try XCTUnwrap(CGImageSourceCreateWithData(dados as CFData, nil))
        let imagem = try XCTUnwrap(CGImageSourceCreateImageAtIndex(origem, 0, nil))
        let pixel = try XCTUnwrap(imagem.cropping(to: CGRect(x: imagem.width - 1, y: 0, width: 1, height: 1)))
        let contexto = try XCTUnwrap(CGContext(data: nil, width: 1, height: 1,
            bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        contexto.draw(pixel, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        let bytes = try XCTUnwrap(contexto.data).assumingMemoryBound(to: UInt8.self)
        return (try XCTUnwrap(CGImageSourceGetType(origem) as String?), bytes[3])
    }

    func testCapaComTransparenciaSeguePNGENaoViraFundoPreto() throws {
        let preparada = try ImagemParaRecorte(dados: imagemTransparente())
        let capa = try canto(preparada.recortar(x: 0, y: 0, largura: 1, altura: 1, saida: (1000, 800)))
        XCTAssertEqual(capa.tipo, "public.png")
        XCTAssertEqual(capa.alfa, 0)
        XCTAssertLessThanOrEqual(preparada.miniatura.count, 128_000)
        let miniatura = try canto(preparada.miniatura)
        XCTAssertEqual(miniatura.tipo, "public.png")
        XCTAssertEqual(miniatura.alfa, 0)
        XCTAssertTrue(ImagemParaRecorte.emURL(preparada.miniatura).hasPrefix("data:image/png;base64,"))
    }

    /// Foto e capa do Painel seguem a mesma regra, sem quadro de saída.
    func testFotoECapaDoPainelComTransparenciaSeguemPNG() throws {
        let preparada = try ImagemParaRecorte(dados: imagemTransparente())
        for recorte in [try preparada.recortar(x: 0, y: 0, largura: 0.8, altura: 1, ladoMaximo: 1024),
                        try preparada.recortar(x: 0, y: 0, largura: 1, altura: 0.5)] {
            let lido = try canto(recorte)
            XCTAssertEqual(lido.tipo, "public.png")
            XCTAssertEqual(lido.alfa, 0)
        }
        // Um recorte só da parte pintada não tem por que ser PNG.
        XCTAssertEqual(try canto(preparada.recortar(x: 0, y: 0, largura: 0.4, altura: 0.5)).tipo, "public.jpeg")
    }

    private func medidas(_ dados: Data) throws -> (largura: Int, altura: Int) {
        let origem = try XCTUnwrap(CGImageSourceCreateWithData(dados as CFData, nil))
        let imagem = try XCTUnwrap(CGImageSourceCreateImageAtIndex(origem, 0, nil))
        return (imagem.width, imagem.height)
    }

    func testAcimaDoLimiteOPNGEncolheSemPassarDaLarguraMinima() throws {
        let preparada = try ImagemParaRecorte(dados: imagemTransparente())
        let inteiro = try preparada.recortar(x: 0, y: 0, largura: 1, altura: 1)
        let menor = try preparada.recortar(x: 0, y: 0, largura: 1, altura: 1, limite: inteiro.count - 1)
        XCTAssertLessThan(try medidas(menor).largura, 1000)
        XCTAssertLessThanOrEqual(menor.count, inteiro.count - 1)
        let noMinimo = try preparada.recortar(x: 0, y: 0, largura: 1, altura: 1, larguraMinima: 900, limite: 1)
        XCTAssertEqual(try medidas(noMinimo).largura, 900)
        XCTAssertEqual(try medidas(preparada.recortar(x: 0, y: 0, largura: 0.8, altura: 1, ladoMaximo: 512)).largura, 512)
    }

    func testImagemOpacaContinuaEmJPEG() throws {
        let preparada = try ImagemParaRecorte(dados: imagem(largura: 1000, altura: 800))
        XCTAssertEqual(try canto(preparada.recortar(x: 0, y: 0, largura: 1, altura: 1, saida: (1000, 800))).tipo, "public.jpeg")
        XCTAssertTrue(ImagemParaRecorte.emURL(preparada.miniatura).hasPrefix("data:image/jpeg;base64,"))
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
    func testLeituraAdmiteImagemReprocessadaMaiorQueLimiteDaEscolha() throws {
        var dados = try imagem(largura: 20, altura: 20)
        dados.append(Data(repeating: 0, count: 10_000_001 - dados.count))
        XCTAssertThrowsError(try ImagemParaRecorte(dados: dados))
        let miniatura = try ImagemParaRecorte(dados: dados, limiteDeEntrada: TipoDoDrive.limiteDoArquivoGuardado).miniatura
        XCTAssertLessThanOrEqual(miniatura.count, 128_000)
    }
}
