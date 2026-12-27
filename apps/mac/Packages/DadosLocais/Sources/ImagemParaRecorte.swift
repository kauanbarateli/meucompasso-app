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
        // Sempre redesenhada: a miniatura sai em RGB, qualquer que seja o espaço da original.
        let pequena = try Self.reduzir(imagem, a: min(1, 512.0 / Double(max(imagem.width, imagem.height))))
        let resultado = try Self.codificar(pequena, ladoMaximo: 512, limite: Self.limiteDaMiniatura,
            qualidades: [0.8, 0.6, 0.4, 0.2])
        guard resultado.count <= Self.limiteDaMiniatura else { throw Recusa.imagem }
        miniatura = resultado
    }

    /// Frações em relação à imagem orientada, com origem no canto superior esquerdo. Acima do
    /// limite, o recorte encolhe, sem passar da largura mínima; quem chama recusa o que sobrar.
    func recortar(x: Double, y: Double, largura: Double, altura: Double, saida: (Int, Int)? = nil,
        ladoMaximo: Int = 4096, larguraMinima: Int = 1, limite: Int = Self.limiteDeBytes) throws -> Data {
        guard [x, y, largura, altura].allSatisfy(\.isFinite), x >= 0, y >= 0,
            largura > 0, altura > 0, x + largura <= 1, y + altura <= 1
        else { throw Recusa.recorte }
        let esquerda = Int((x * Double(imagem.width)).rounded(.down))
        let topo = Int((y * Double(imagem.height)).rounded(.down))
        let direita = min(imagem.width, Int(((x + largura) * Double(imagem.width)).rounded(.down)))
        let baixo = min(imagem.height, Int(((y + altura) * Double(imagem.height)).rounded(.down)))
        guard direita > esquerda, baixo > topo,
            var recortada = imagem.cropping(to: CGRect(x: esquerda, y: topo, width: direita - esquerda, height: baixo - topo))
        else { throw Recusa.recorte }
        if let (larguraFinal, alturaFinal) = saida {
            // Preenche o quadro sem esticar: a sobra de arredondamento sai pelas bordas.
            let escala = max(Double(larguraFinal) / Double(recortada.width), Double(alturaFinal) / Double(recortada.height))
            recortada = try Self.desenhar(recortada, em: (larguraFinal, alturaFinal),
                como: (Double(recortada.width) * escala, Double(recortada.height) * escala))
        }
        return try Self.codificar(recortada, ladoMaximo: ladoMaximo, larguraMinima: larguraMinima,
            limite: limite, qualidades: [0.9])
    }

    /// O tipo do que saiu daqui, lido dos próprios bytes.
    static func tipo(de dados: Data) -> TipoDoDrive {
        dados.starts(with: [0x89, 0x50, 0x4E, 0x47]) ? .png : .jpeg
    }

    static func emURL(_ dados: Data) -> String {
        "data:\(tipo(de: dados).rawValue);base64," + dados.base64EncodedString()
    }

    /// A regra única: com pixel transparente sai PNG, porque JPEG pintaria o fundo de preto; sem,
    /// sai JPEG. Passando do limite, baixa a qualidade do JPEG e depois o tamanho.
    private static func codificar(_ imagem: CGImage, ladoMaximo: Int, larguraMinima: Int = 1,
        limite: Int, qualidades: [Double]) throws -> Data {
        let transparente = try temTransparencia(imagem)
        var escala = min(1, Double(ladoMaximo) / Double(max(imagem.width, imagem.height)))
        let menor = min(1, Double(larguraMinima) / Double(imagem.width))
        while true {
            let atual = escala < 1 ? try reduzir(imagem, a: escala) : imagem
            var dados = Data()
            if transparente {
                dados = try gravar(atual, tipo: "public.png")
            } else {
                for qualidade in qualidades {
                    dados = try gravar(atual, tipo: "public.jpeg", qualidade: qualidade)
                    if dados.count <= limite { break }
                }
            }
            let proxima = max(escala * 0.75, menor)
            if dados.count <= limite || proxima >= escala || min(atual.width, atual.height) == 1 { return dados }
            escala = proxima
        }
    }

    private static func reduzir(_ imagem: CGImage, a escala: Double) throws -> CGImage {
        let largura = max(1, Int((Double(imagem.width) * escala).rounded()))
        let altura = max(1, Int((Double(imagem.height) * escala).rounded()))
        return try desenhar(imagem, em: (largura, altura), como: (Double(largura), Double(altura)))
    }

    private static func contexto(_ largura: Int, _ altura: Int) throws -> CGContext {
        guard let contexto = CGContext(data: nil, width: largura, height: altura,
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw Recusa.imagem }
        contexto.interpolationQuality = .high
        return contexto
    }

    /// Centrada em um quadro do tamanho `quadro`, no tamanho `como`.
    private static func desenhar(_ imagem: CGImage, em quadro: (Int, Int), como: (Double, Double)) throws -> CGImage {
        let contexto = try contexto(quadro.0, quadro.1)
        contexto.draw(imagem, in: CGRect(x: (Double(quadro.0) - como.0) / 2, y: (Double(quadro.1) - como.1) / 2,
            width: como.0, height: como.1))
        guard let pronta = contexto.makeImage() else { throw Recusa.imagem }
        return pronta
    }

    private static func temTransparencia(_ imagem: CGImage) throws -> Bool {
        let semAlfa: [CGImageAlphaInfo] = [CGImageAlphaInfo.none, .noneSkipFirst, .noneSkipLast]
        if semAlfa.contains(imagem.alphaInfo) { return false }
        let contexto = try contexto(imagem.width, imagem.height)
        contexto.draw(imagem, in: CGRect(x: 0, y: 0, width: imagem.width, height: imagem.height))
        guard let base = contexto.data else { throw Recusa.imagem }
        let bytes = base.assumingMemoryBound(to: UInt8.self)
        for linha in 0..<contexto.height {
            for coluna in 0..<contexto.width where bytes[linha * contexto.bytesPerRow + coluna * 4 + 3] < 255 {
                return true
            }
        }
        return false
    }

    private static func gravar(_ imagem: CGImage, tipo: String, qualidade: Double? = nil) throws -> Data {
        let dados = NSMutableData()
        guard let destino = CGImageDestinationCreateWithData(dados as CFMutableData, tipo as CFString, 1, nil)
        else { throw Recusa.imagem }
        let opcoes = qualidade.map { [kCGImageDestinationLossyCompressionQuality: $0] as CFDictionary }
        CGImageDestinationAddImage(destino, imagem, opcoes)
        guard CGImageDestinationFinalize(destino) else { throw Recusa.imagem }
        return dados as Data
    }
}

/// Também reprocessa cópias antigas antes de entregar uma prévia à página.
package func miniaturaParaAPagina(_ dados: Data) throws -> Data {
    try ImagemParaRecorte(dados: dados).miniatura
}

/// "image/png" ou "image/jpeg", para quem guarda ou entrega a miniatura.
package func tipoDaMiniatura(_ dados: Data) -> String { ImagemParaRecorte.tipo(de: dados).rawValue }
