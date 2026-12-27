import Foundation

enum TipoDoDrive: String, Codable, Sendable {
    case pdf = "application/pdf"
    case jpeg = "image/jpeg"
    case png = "image/png"
    case zip = "application/zip"
    case binario = "application/octet-stream"

    var extensao: String {
        switch self {
        case .pdf: "pdf"
        case .jpeg: "jpg"
        case .png: "png"
        case .zip: "zip"
        case .binario: "bin"
        }
    }

    static let limiteDoArquivoGuardado = 50_000_000

    var limiteDeBytes: Int {
        (self == .jpeg || self == .png) ? 10_000_000 : 50_000_000
    }

    func reconhece(_ inicio: Data) -> Bool {
        switch self {
        case .pdf: inicio.starts(with: "%PDF-".utf8)
        case .jpeg: inicio.starts(with: [0xff, 0xd8, 0xff])
        case .png: inicio.starts(with: [137, 80, 78, 71, 13, 10, 26, 10])
        case .zip: inicio.starts(with: [0x50, 0x4b, 0x03, 0x04])
        case .binario: !inicio.isEmpty
        }
    }
}

enum NomeDoDrive {
    private static let extensoesConhecidas: Set<String> = ["pdf", "png", "jpeg", "jpg", "zip", "bin", "docx", "xlsx", "pptx", "command"]
    private static let margens = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "."))
    private static let proibidos = CharacterSet(charactersIn: "/\\:")

    static func sugerir(_ nome: String, tipo: TipoDoDrive) -> String {
        let limpo = limpar(nome)
        let partes = separarExtensao(limpo)
        let office = tipo == .zip && ["docx", "xlsx", "pptx"].contains(partes.extensao)
        let base = (office || extensoesConhecidas.contains(partes.extensao)) ? partes.base : limpo
        let sufixo = "." + (office ? partes.extensao : tipo.extensao)
        var restantes = 200 - sufixo.utf8.count
        let prefixo = base.trimmingCharacters(in: margens).prefix { caractere in
            restantes -= caractere.utf8.count
            return restantes >= 0
        }.trimmingCharacters(in: margens)
        return (prefixo.unicodeScalars.contains(where: temTinta) ? prefixo : "Arquivo") + sufixo
    }

    static func aceita(_ nome: String, tipo: TipoDoDrive) -> Bool {
        let normal = nome.precomposedStringWithCanonicalMapping
        let partes = separarExtensao(normal)
        let office = tipo == .zip && ["docx", "xlsx", "pptx"].contains(partes.extensao)
        guard partes.extensao == tipo.extensao || (tipo == .jpeg && partes.extensao == "jpeg") || office,
            normal.utf8.count <= 200, partes.base.unicodeScalars.contains(where: temTinta)
        else { return false }
        return normal.utf8.elementsEqual(limpar(normal).utf8)
            && partes.base.utf8.elementsEqual(partes.base.trimmingCharacters(in: margens).utf8)
    }

    private static func separarExtensao(_ nome: String) -> (base: String, extensao: String) {
        guard let ponto = nome.lastIndex(of: ".") else { return (nome, "") }
        return (String(nome[..<ponto]), String(nome[nome.index(after: ponto)...]).lowercased())
    }

    private static func limpar(_ nome: String) -> String {
        let normal = nome.precomposedStringWithCanonicalMapping
        let caracteres = normal.flatMap { caractere -> [Unicode.Scalar] in
            let emojiComposto = caractere.unicodeScalars.filter { $0.properties.isEmoji }.count >= 2
            return caractere.unicodeScalars.compactMap { escalar in
                if escalar.value == 0x200D && emojiComposto { return escalar }
                if proibidos.contains(escalar) { return "_" }
                switch escalar.properties.generalCategory {
                case .control, .format, .lineSeparator, .paragraphSeparator, .unassigned, .privateUse:
                    return nil
                default:
                    return escalar
                }
            }
        }
        return String(String.UnicodeScalarView(caracteres)).precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: margens)
    }

    private static func temTinta(_ escalar: Unicode.Scalar) -> Bool {
        if escalar.properties.isWhitespace || escalar.properties.isDefaultIgnorableCodePoint { return false }
        if [0x115F, 0x1160, 0x2800, 0x3164, 0xFFA0].contains(escalar.value) { return false }
        switch escalar.properties.generalCategory {
        case .nonspacingMark, .enclosingMark: return false
        default: return true
        }
    }
}
