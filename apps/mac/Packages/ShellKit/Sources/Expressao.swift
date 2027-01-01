import Foundation

/// A conferência de formato do app, com o motor de expressões do sistema. O de
/// `range(of:options:.regularExpression)` interrompe o processo no macOS 15 com um texto válido;
/// este recusa, e é o mesmo em toda versão.
public enum Expressao {
    /// O texto inteiro tem o formato. Sem aceitar quebra no fim.
    public static func casa(_ texto: String, _ expressao: String) -> Bool {
        guard let regra = guardadas.regra(expressao) else { return false }
        let todo = NSRange(location: 0, length: texto.utf16.count)
        guard let achado = regra.compilada.firstMatch(in: texto, range: todo) else { return false }
        return regra.tamanhos.allSatisfy { nome, limites in
            let trecho = achado.range(withName: nome)
            return trecho.location == NSNotFound || limites.contains(trecho.length)
        }
    }

    fileprivate struct Regra {
        let compilada: NSRegularExpression
        /// O tamanho, em UTF-16, de cada repetição grande.
        let tamanhos: [(String, ClosedRange<Int>)]
    }

    /// Cada expressão é compilada uma vez.
    private final class Guardadas: @unchecked Sendable {
        private let trava = NSLock()
        private var regras: [String: Regra] = [:]

        fileprivate func regra(_ expressao: String) -> Regra? {
            trava.lock()
            defer { trava.unlock() }
            if let pronta = regras[expressao] { return pronta }
            let nova = Expressao.compilar(expressao)
            regras[expressao] = nova
            return nova
        }
    }

    private static let guardadas = Guardadas()

    /// Uma classe repetida com limite de quatro algarismos ou mais. O motor do sistema gasta pilha
    /// a cada volta de `{m,n}` e desiste no meio de um texto longo válido: vira `*`, que não gasta,
    /// e o tamanho se confere depois. Vale enquanto a classe não repetir o que vem depois dela.
    private static let repeticaoGrande = #"(\[(?:\\.|[^\]\\])*\])\{([0-9]+),([0-9]{4,})\}"#

    private static func compilar(_ expressao: String) -> Regra? {
        guard let procura = try? NSRegularExpression(pattern: repeticaoGrande) else { return nil }
        var corpo = expressao
        var tamanhos: [(String, ClosedRange<Int>)] = []
        let inteira = NSRange(location: 0, length: expressao.utf16.count)
        // De trás para a frente, para as posições anteriores continuarem valendo.
        for achado in procura.matches(in: expressao, range: inteira).reversed() {
            func grupo(_ numero: Int) -> String? {
                Range(achado.range(at: numero), in: expressao).map { String(expressao[$0]) }
            }
            guard let classe = grupo(1), let minimo = grupo(2).flatMap({ Int($0) }),
                let maximo = grupo(3).flatMap({ Int($0) }), minimo <= maximo,
                let todo = Range(achado.range, in: corpo)
            else { return nil }
            let nome = "repeticao\(tamanhos.count)"
            corpo.replaceSubrange(todo, with: "(?<\(nome)>\(classe)*)")
            tamanhos.append((nome, minimo...maximo))
        }
        guard let compilada = try? NSRegularExpression(pattern: "\\A(?:\(corpo))\\z") else { return nil }
        return Regra(compilada: compilada, tamanhos: tamanhos)
    }
}
