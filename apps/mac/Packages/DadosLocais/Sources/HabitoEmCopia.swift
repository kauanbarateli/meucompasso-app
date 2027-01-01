import Foundation
import ShellKit

/// Um hábito na cópia: nome, ícone, começo e, em campos com o dia no nome, as marcas, as metas e
/// os períodos parados. O valor de cada um é simples, como o motor exige.
public struct HabitoEmCopia: Codable, Sendable {
    public let name: String
    public let icon: String
    public let started_on: String
    public let dias: [String: ValorDoDia]

    public enum ValorDoDia: Sendable, Equatable {
        /// `day_`: o dia foi marcado à mão. `study_`: o estudo contou no dia.
        case marca(Bool)
        /// `goal_`: vezes por semana desde aquela segunda.
        case meta(Int)
        /// `weekdays_`: os dias escolhidos desde aquela segunda, um bit por dia (ADR 0146).
        case escolhidos(Int)
        /// `pause_` e `archive_`: o dia em que voltou, ou nulo enquanto segue parado.
        case parada(String?)
    }

    static let icones = ["target", "steps", "book", "graduation", "sprout", "flame"]
    private static let diaNoNome = #"\A(day|study|goal|weekdays|pause|archive)_\d{4}_\d{2}_\d{2}\z"#
    private static let dia = #"\A\d{4}-\d{2}-\d{2}\z"#

    private struct Chave: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    public init(from decoder: any Decoder) throws {
        let campos = try decoder.container(keyedBy: Chave.self)
        name = try campos.decode(String.self, forKey: Chave(stringValue: "name"))
        icon = try campos.decode(String.self, forKey: Chave(stringValue: "icon"))
        started_on = try campos.decode(String.self, forKey: Chave(stringValue: "started_on"))
        var dias: [String: ValorDoDia] = [:]
        // Campo que este app não conhece fica de fora, sem recusar a página.
        for chave in campos.allKeys
        where Expressao.casa(chave.stringValue, Self.diaNoNome) {
            if chave.stringValue.hasPrefix("day_") || chave.stringValue.hasPrefix("study_") {
                dias[chave.stringValue] = .marca(try campos.decode(Bool.self, forKey: chave))
            } else if chave.stringValue.hasPrefix("goal_") {
                dias[chave.stringValue] = .meta(try campos.decode(Int.self, forKey: chave))
            } else if chave.stringValue.hasPrefix("weekdays_") {
                dias[chave.stringValue] = .escolhidos(try campos.decode(Int.self, forKey: chave))
            } else {
                dias[chave.stringValue] = .parada(
                    try campos.decodeNil(forKey: chave) ? nil : campos.decode(String.self, forKey: chave))
            }
        }
        self.dias = dias
    }

    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Chave.self)
        try campos.encode(name, forKey: Chave(stringValue: "name"))
        try campos.encode(icon, forKey: Chave(stringValue: "icon"))
        try campos.encode(started_on, forKey: Chave(stringValue: "started_on"))
        for (nome, valor) in dias {
            let chave = Chave(stringValue: nome)
            switch valor {
            case .marca(let marcado): try campos.encode(marcado, forKey: chave)
            case .meta(let vezes): try campos.encode(vezes, forKey: chave)
            case .escolhidos(let escolhidos): try campos.encode(escolhidos, forKey: chave)
            case .parada(let volta): try campos.encode(volta, forKey: chave)
            }
        }
    }

    var valido: Bool {
        !name.isEmpty && name.unicodeScalars.count <= 200 && Self.icones.contains(icon)
            && Expressao.casa(started_on, Self.dia)
            && dias.values.allSatisfy { Self.aceito($0) }
    }

    private static func aceito(_ valor: ValorDoDia) -> Bool {
        switch valor {
        case .marca: return true
        case .meta(let vezes): return (1...7).contains(vezes)
        case .escolhidos(let escolhidos): return (1...127).contains(escolhidos)
        case .parada(let volta):
            guard let volta else { return true }
            return Expressao.casa(volta, dia)
        }
    }
}
