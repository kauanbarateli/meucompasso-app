import Foundation

/// Um registro da Agenda na cópia: evento, reserva, filtro ou evento de conta Google. Os valores
/// são todos simples, como o motor exige: o que é objeto ou lista vem como texto em JSON.
public struct AgendaEmCopia: Codable, Sendable {
    public let campos: [String: Valor]

    public enum Valor: Sendable, Equatable {
        case texto(String)
        case numero(Int)
        case logico(Bool)
        case nulo
    }

    static let tipos = ["evento", "reserva", "preferencia_agenda_google", "evento_google"]
    private static let excecao = #"\Aexception_\d{4}_\d{2}_\d{2}\z"#
    private static let doGoogle: Set<String> = [
        "connection_id", "connection_label", "calendar_id", "external_id", "title", "cancelled",
        "ical_uid", "attendees", "attendees_incomplete", "self_response", "location", "meeting_url",
        "start_day", "start_at", "start_zone", "end_day", "end_at", "end_zone", "series_id",
        "original_start", "recurrence", "event_changed_at",
    ]
    private static let proprios: Set<String> = [
        "title", "category", "location", "description", "quando", "exceptions_version", "excluido",
        "task_id", "filter", "categories",
    ]

    private struct Chave: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }

    public init(from decoder: any Decoder) throws {
        let lidos = try decoder.container(keyedBy: Chave.self)
        var campos: [String: Valor] = [:]
        // Campo que este app não conhece fica de fora, sem recusar a página.
        for chave in lidos.allKeys
        where Self.proprios.contains(chave.stringValue) || Self.doGoogle.contains(chave.stringValue)
            || chave.stringValue.range(of: Self.excecao, options: .regularExpression) != nil {
            if try lidos.decodeNil(forKey: chave) {
                campos[chave.stringValue] = .nulo
            } else if let logico = try? lidos.decode(Bool.self, forKey: chave) {
                campos[chave.stringValue] = .logico(logico)
            } else if let numero = try? lidos.decode(Int.self, forKey: chave) {
                campos[chave.stringValue] = .numero(numero)
            } else {
                campos[chave.stringValue] = .texto(try lidos.decode(String.self, forKey: chave))
            }
        }
        self.campos = campos
    }

    public func encode(to encoder: any Encoder) throws {
        var saida = encoder.container(keyedBy: Chave.self)
        for (nome, valor) in campos {
            let chave = Chave(stringValue: nome)
            switch valor {
            case .texto(let texto): try saida.encode(texto, forKey: chave)
            case .numero(let numero): try saida.encode(numero, forKey: chave)
            case .logico(let logico): try saida.encode(logico, forKey: chave)
            case .nulo: try saida.encodeNil(forKey: chave)
            }
        }
    }

    private func texto(_ nome: String) -> String? {
        guard case .texto(let valor)? = campos[nome] else { return nil }
        return valor
    }

    private func logico(_ nome: String) -> Bool {
        if case .logico? = campos[nome] { return true }
        return false
    }

    private func json(_ nome: String) -> Bool {
        guard let dados = texto(nome)?.data(using: .utf8) else { return false }
        return (try? JSONSerialization.jsonObject(with: dados)) != nil
    }

    /// Cada tipo exige o que a leitura do Mac usa.
    func valido(_ tipo: String) -> Bool {
        switch tipo {
        case "evento":
            guard case .numero? = campos["exceptions_version"] else { return false }
            return texto("title")?.isEmpty == false && texto("category") != nil && json("quando")
                && logico("excluido")
        case "reserva":
            return texto("task_id").flatMap(UUID.init(uuidString:)) != nil && json("quando") && logico("excluido")
        case "preferencia_agenda_google":
            return json("filter") && json("categories")
        case "evento_google":
            return texto("connection_id").flatMap(UUID.init(uuidString:)) != nil && texto("connection_label") != nil
                && texto("calendar_id") != nil && texto("external_id") != nil && logico("cancelled")
                && logico("attendees_incomplete") && json("attendees") && json("recurrence")
                && texto("event_changed_at") != nil
        default:
            return false
        }
    }
}
