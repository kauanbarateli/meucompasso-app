import CoreGraphics
import Foundation
import ImageIO

struct RGB {
    let vermelho: Double
    let verde: Double
    let azul: Double

    init(_ hex: UInt32) {
        vermelho = Double((hex >> 16) & 255) / 255
        verde = Double((hex >> 8) & 255) / 255
        azul = Double(hex & 255) / 255
    }
}

struct Imagem {
    let largura: Int
    let altura: Int
    private let rgba: [UInt8]

    init?(caminho: String) {
        let url = URL(fileURLWithPath: caminho) as CFURL
        guard let fonte = CGImageSourceCreateWithURL(url, nil),
            let imagem = CGImageSourceCreateImageAtIndex(fonte, 0, nil),
            let espaco = CGColorSpace(name: CGColorSpace.sRGB)
        else { return nil }
        let largura = imagem.width
        let altura = imagem.height
        var bytes = [UInt8](repeating: 0, count: largura * altura * 4)
        let converteu = bytes.withUnsafeMutableBytes { dados in
            guard let contexto = CGContext(
                data: dados.baseAddress, width: largura, height: altura, bitsPerComponent: 8,
                bytesPerRow: largura * 4, space: espaco,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
            else { return false }
            contexto.draw(imagem, in: CGRect(x: 0, y: 0, width: largura, height: altura))
            return true
        }
        guard converteu else { return nil }
        self.largura = largura
        self.altura = altura
        rgba = bytes
    }

    func luminancia(x: Int, y: Int, sobre fundo: RGB) -> Double {
        let indice = (y * largura + x) * 4
        let passaFundo = 1 - Double(rgba[indice + 3]) / 255
        func linear(_ canal: Int, _ corDeFundo: Double) -> Double {
            let srgb = Double(rgba[indice + canal]) / 255 + corDeFundo * passaFundo
            return srgb <= 0.04045 ? srgb / 12.92 : pow((srgb + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(0, fundo.vermelho) + 0.7152 * linear(1, fundo.verde) + 0.0722 * linear(2, fundo.azul)
    }
}

func falhar(_ texto: String) -> Never {
    FileHandle.standardError.write(Data("\(texto)\n".utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 7 || args.count == 10,
    let comTexto = Imagem(caminho: args[1]),
    let semTexto = Imagem(caminho: args[2]),
    comTexto.largura == semTexto.largura, comTexto.altura == semTexto.altura,
    let cor = UInt32(args[3], radix: 16),
    let larguraEmPontos = Double(args[4]), larguraEmPontos > 0,
    let faixa = Double(args[5]), faixa > 0
else { falhar("Capturas ou dimensões inválidas.") }

let fundo = RGB(cor)
let esquerda = args.count == 10 ? Int(args[7]) ?? -1 : 0
let topo = args.count == 10 ? Int(args[8]) ?? -1 : 0
let largura = args.count == 10 ? Int(args[9]) ?? 0 : comTexto.largura
guard esquerda >= 0, topo >= 0, largura > 0,
    esquerda + largura <= comTexto.largura, topo < comTexto.altura
else { falhar("A janela não cabe na captura composta.") }
let escala = Double(largura) / larguraEmPontos
let fimDaFaixa = min(topo + Int((faixa * escala).rounded()), comTexto.altura)
let grafite = args[6] == "grafite"
var contrastes: [Double] = []

// Ocultar só o título na segunda captura isola seus glifos da barra e dos controles nativos,
// inclusive quando o AppKit alinha o texto à esquerda.
for y in topo..<fimDaFaixa {
    for x in esquerda..<(esquerda + largura) {
        let base = semTexto.luminancia(x: x, y: y, sobre: fundo)
        let texto = comTexto.luminancia(x: x, y: y, sobre: fundo)
        if grafite ? texto - base > 0.025 : base - texto > 0.025 {
            contrastes.append((max(base, texto) + 0.05) / (min(base, texto) + 0.05))
        }
    }
}
guard contrastes.count >= 40 else { falhar("A faixa não contém amostras suficientes do título.") }
contrastes.sort()
// O percentil 90 representa o interior dos traços, com influência menor da suavização nas bordas.
print(contrastes[(contrastes.count - 1) * 9 / 10])
