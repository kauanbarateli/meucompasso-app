#if ENSAIO
    import CoreGraphics
    import Foundation
    import ImageIO
    @preconcurrency import ScreenCaptureKit
    import UniformTypeIdentifiers

    @available(macOS 14.4, *)
    @MainActor
    enum CapturaDaJanelaDeEnsaio {
        enum Falha: String, Error {
            case janelasForaDoEnsaio
            case areaForaDoMonitor
            case imagemComDimensoesInesperadas
            case amostraInvalida
            case pngInvalido
        }

        static func capturar(janela: Int, fundo: Int, faixa: CGFloat) async throws -> [String: Any] {
            let conteudo = try await SCShareableContent.currentProcess
            let processo = ProcessInfo.processInfo.processIdentifier
            guard janela > 0, fundo > 0, janela != fundo,
                let idFrente = CGWindowID(exactly: janela), let idAtras = CGWindowID(exactly: fundo),
                let frente = conteudo.windows.first(where: { $0.windowID == idFrente }),
                let atras = conteudo.windows.first(where: { $0.windowID == idAtras }),
                frente.owningApplication?.processID == processo,
                atras.owningApplication?.processID == processo
            else { throw Falha.janelasForaDoEnsaio }

            let area = frente.frame.union(atras.frame).integral
            guard atras.frame.contains(frente.frame),
                let monitor = conteudo.displays.first(where: { $0.frame.contains(area) }),
                area != monitor.frame
            else { throw Falha.areaForaDoMonitor }

            let filtro = SCContentFilter(display: monitor, including: [frente, atras])
            filtro.includeMenuBar = false
            let escala = CGFloat(filtro.pointPixelScale)
            let configuracao = SCStreamConfiguration()
            configuracao.sourceRect = area.offsetBy(dx: -monitor.frame.minX, dy: -monitor.frame.minY)
            configuracao.width = Int((area.width * escala).rounded())
            configuracao.height = Int((area.height * escala).rounded())
            configuracao.showsCursor = false
            configuracao.ignoreShadowsDisplay = true
            configuracao.colorSpaceName = CGColorSpace.sRGB

            let imagem = try await SCScreenshotManager.captureImage(contentFilter: filtro, configuration: configuracao)
            guard imagem.width == configuracao.width, imagem.height == configuracao.height
            else { throw Falha.imagemComDimensoesInesperadas }
            let recorte = frente.frame.offsetBy(dx: -area.minX, dy: -area.minY)
                .applying(CGAffineTransform(scaleX: escala, y: escala)).integral

            // A faixa acima da janela comprova o fundo capturado. A região à direita
            // da barra fica longe do título à esquerda ou ao centro e dos controles.
            let corDoFundo = try amostra(imagem, x: recorte.midX, y: recorte.minY / 2)
            let corDaBarra = try amostra(
                imagem, x: recorte.minX + recorte.width * 0.8, y: recorte.minY + faixa * escala / 2)
            let dados = NSMutableData()
            guard let destino = CGImageDestinationCreateWithData(dados, UTType.png.identifier as CFString, 1, nil)
            else { throw Falha.pngInvalido }
            CGImageDestinationAddImage(destino, imagem, nil)
            guard CGImageDestinationFinalize(destino) else { throw Falha.pngInvalido }
            return [
                "imagem": dados.base64EncodedString(),
                "numeros": [janela, fundo],
                "recorte": [Int(recorte.minX), Int(recorte.minY), Int(recorte.width)],
                "largura": frente.frame.width,
                "faixa": faixa,
                "barra": corDaBarra,
                "fundo": corDoFundo,
            ]
        }

        private static func amostra(_ imagem: CGImage, x: CGFloat, y: CGFloat) throws -> [UInt8] {
            let area = CGRect(x: x.rounded() - 4, y: y.rounded() - 4, width: 8, height: 8)
            guard CGRect(x: 0, y: 0, width: imagem.width, height: imagem.height).contains(area),
                let parte = imagem.cropping(to: area), let espaco = CGColorSpace(name: CGColorSpace.sRGB)
            else { throw Falha.amostraInvalida }
            var rgba = [UInt8](repeating: 0, count: 4)
            let converteu = rgba.withUnsafeMutableBytes { dados in
                guard let contexto = CGContext(
                    data: dados.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                    space: espaco,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
                else { return false }
                contexto.interpolationQuality = .high
                contexto.draw(parte, in: CGRect(x: 0, y: 0, width: 1, height: 1))
                return true
            }
            guard converteu, rgba[3] == 255 else { throw Falha.amostraInvalida }
            return Array(rgba.prefix(3))
        }
    }
#endif
