import Foundation

/// Em que formato estão os dados desta pasta. Uma versão anterior do app, aberta sobre dados que
/// uma mais nova mudou, recusa em vez de interpretar o que não conhece.
public enum FormatoDosDados {
    /// Sobe só quando uma versão grava o que a anterior não lê.
    public static let atual = 1

    /// Falso: os dados são de um formato mais novo, ou a marca não se lê. Nada deve ser tocado.
    public static func abrir(_ pasta: URL, formato: Int = atual) -> Bool {
        let marca = pasta.appendingPathComponent("formato-dos-dados")
        let arquivos = FileManager.default
        if arquivos.fileExists(atPath: marca.path) {
            guard let texto = try? String(contentsOf: marca, encoding: .utf8),
                let gravado = Int(texto.trimmingCharacters(in: .whitespacesAndNewlines)), gravado <= formato
            else { return false }
            if gravado == formato { return true }
        }
        try? arquivos.createDirectory(at: pasta, withIntermediateDirectories: true)
        try? Data("\(formato)\n".utf8).write(to: marca, options: .atomic)
        return true
    }
}
