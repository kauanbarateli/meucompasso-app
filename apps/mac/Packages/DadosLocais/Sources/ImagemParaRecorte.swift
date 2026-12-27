import CoreGraphics
import Foundation
import ImageIO

/// Conserva somente pixels orientados e limitados; nunca devolve a imagem original à página.
struct ImagemParaRecorte: @unchecked Sendable {
    enum Recusa: Error { case imagem, recorte }
    static let limiteDeBytes = 10_000_000
    static let limiteDePixels = 50_000_000
    static let limiteDaMiniatura = 128_000
    private let imagem: CGImage
    let miniatura: Data
    var largura: Int { imagem.width }
    var altura: Int { imagem.height }

    init(dados: Data, limiteDeEntrada: Int = Self.limiteDeBytes) throws {
        guard (1...TipoDoDrive.limiteDoArquivoGuardado).contains(limiteDeEntrada),
            (1...limiteDeEntrada).contains(dados.count),
            let origem = CGImageSourceCreateWithData(dados as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
            CGImageSourceGetCount(origem) == 1,
            let tipo = CGImageSourceGetType(origem) as String?, ["public.jpeg", "public.png"].contains(tipo),
            let propriedades = CGImageSourceCopyPropertiesAtIndex(origem, 0, nil) as? [CFString: Any],
            let largura = propriedades[kCGImagePropertyPixelWidth] as? Int,
            let altura = propriedades[kCGImagePropertyPixelHeight] as? Int,
            largura > 0, altura > 0, largura <= 16_384, altura <= 16_384,
            largura <= Self.limiteDePixels / altura,
            let imagem = CGImageSourceCreateThumbnailAtIndex(origem, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 4096,
                kCGImageSourceShouldCacheImmediately: true,
            ] as CFDictionary)
        else { throw Recusa.imagem }
        self.imagem = imagem
        let escala = min(1, 512.0 / Double(max(imagem.width, imagem.height)))
        let larguraMiniatura = max(1, Int((Double(imagem.width) * escala).rounded()))
        let alturaMiniatura = max(1, Int((Double(imagem.height) * escala).rounded()))
        guard let contexto = CGContext(data: nil, width: larguraMiniatura, height: alturaMiniatura,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw Recusa.imagem }
        contexto.interpolationQuality = .high
        contexto.draw(imagem, in: CGRect(x: 0, y: 0, width: larguraMiniatura, height: alturaMiniatura))
        guard let pequena = contexto.makeImage() else { throw Recusa.imagem }
        var resultado: Data?
        for qualidade in [0.8, 0.6, 0.4, 0.2] {
            let dados = try Self.jpeg(pequena, qualidade: qualidade)
            if dados.count <= Self.limiteDaMiniatura { resultado = dados; break }
        }
        guard let resultado else { throw Recusa.imagem }
        miniatura = resultado
    }

    /// Frações em relação à imagem orientada, com origem no canto superior esquerdo.
    func recortar(x: Double, y: Double, largura: Double, altura: Double, saida: (Int, Int)? = nil) throws -> Data {
        guard [x, y, largura, altura].allSatisfy(\.isFinite), x >= 0, y >= 0,
            largura > 0, altura > 0, x + largura <= 1, y + altura <= 1
        else { throw Recusa.recorte }
        let esquerda = Int((x * Double(imagem.width)).rounded(.down))
        let topo = Int((y * Double(imagem.height)).rounded(.down))
        let direita = min(imagem.width, Int(((x + largura) * Double(imagem.width)).rounded(.down)))
        let baixo = min(imagem.height, Int(((y + altura) * Double(imagem.height)).rounded(.down)))
        guard direita > esquerda, baixo > topo,
            let recortada = imagem.cropping(to: CGRect(x: esquerda, y: topo, width: direita - esquerda, height: baixo - topo))
        else { throw Recusa.recorte }
        guard let (larguraFinal, alturaFinal) = saida else { return try Self.jpeg(recortada, qualidade: 0.9) }
        // Preenche o quadro sem esticar: a sobra de arredondamento sai pelas bordas.
        guard let contexto = CGContext(data: nil, width: larguraFinal, height: alturaFinal,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw Recusa.imagem }
        let escala = max(Double(larguraFinal) / Double(recortada.width), Double(alturaFinal) / Double(recortada.height))
        let (l, a) = (Double(recortada.width) * escala, Double(recortada.height) * escala)
        contexto.interpolationQuality = .high
        contexto.draw(recortada, in: CGRect(x: (Double(larguraFinal) - l) / 2, y: (Double(alturaFinal) - a) / 2,
            width: l, height: a))
        guard let pronta = contexto.makeImage() else { throw Recusa.imagem }
        // JPEG não guarda transparência: esta capa segue em PNG, como no site.
        return Self.temTransparencia(contexto) ? try Self.png(pronta) : try Self.jpeg(pronta, qualidade: 0.9)
    }

    /// A miniatura para mostrar. Com pixels transparentes volta em PNG, e o fundo é o da tela.
    func previa() throws -> String {
        for lado in [512.0, 384, 256, 128] {
            let escala = min(1, lado / Double(max(imagem.width, imagem.height)))
            let largura = max(1, Int((Double(imagem.width) * escala).rounded()))
            let altura = max(1, Int((Double(imagem.height) * escala).rounded()))
            guard let contexto = CGContext(data: nil, width: largura, height: altura,
                bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { throw Recusa.imagem }
            contexto.interpolationQuality = .high
            contexto.draw(imagem, in: CGRect(x: 0, y: 0, width: largura, height: altura))
            guard Self.temTransparencia(contexto) else { break }
            guard let pequena = contexto.makeImage() else { throw Recusa.imagem }
            let dados = try Self.png(pequena)
            if dados.count <= Self.limiteDaMiniatura { return "data:image/png;base64," + dados.base64EncodedString() }
        }
        return "data:image/jpeg;base64," + miniatura.base64EncodedString()
    }

    /// Para contextos RGBA de 8 bits com o alfa por último.
    private static func temTransparencia(_ contexto: CGContext) -> Bool {
        guard let base = contexto.data else { return false }
        let bytes = base.assumingMemoryBound(to: UInt8.self)
        for linha in 0..<contexto.height {
            for coluna in 0..<contexto.width where bytes[linha * contexto.bytesPerRow + coluna * 4 + 3] < 255 {
                return true
            }
        }
        return false
    }

    private static func png(_ imagem: CGImage) throws -> Data {
        let dados = NSMutableData()
        guard let destino = CGImageDestinationCreateWithData(dados as CFMutableData, "public.png" as CFString, 1, nil)
        else { throw Recusa.imagem }
        CGImageDestinationAddImage(destino, imagem, nil)
        guard CGImageDestinationFinalize(destino) else { throw Recusa.imagem }
        return dados as Data
    }

    private static func jpeg(_ imagem: CGImage, qualidade: Double) throws -> Data {
        let dados = NSMutableData()
        guard let destino = CGImageDestinationCreateWithData(dados as CFMutableData, "public.jpeg" as CFString, 1, nil)
        else { throw Recusa.imagem }
        CGImageDestinationAddImage(destino, imagem, [kCGImageDestinationLossyCompressionQuality: qualidade] as CFDictionary)
        guard CGImageDestinationFinalize(destino) else { throw Recusa.imagem }
        return dados as Data
    }
}

/// Também reprocessa cópias antigas antes de entregar uma prévia à página.
package func miniaturaParaAPagina(_ dados: Data) throws -> Data {
    try ImagemParaRecorte(dados: dados).miniatura
}
