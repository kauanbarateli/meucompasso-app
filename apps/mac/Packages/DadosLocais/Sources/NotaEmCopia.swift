import Foundation

/// Um caderno na cópia: o nome e a data em que nasceu.
public struct CadernoEmCopia: Codable, Sendable {
    public let name: String
    public let created_at: String

    var valido: Bool { !name.isEmpty && name.unicodeScalars.count <= 80 }
}

/// Uma nota na cópia. Sem o documento, ela é grande demais para vir e abre com internet.
public struct NotaEmCopia: Codable, Sendable {
    public let title: String
    public let content: String?
    public let first_line: String
    public let notebook_id: String?
    public let archived: Bool
    public let created_at: String
    public let changed_at: String

    private static let identificador = #"\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z"#
    private static let maiorDocumento = 180 * 1024

    private enum Campo: String, CodingKey {
        case title, content, first_line, notebook_id, archived, created_at, changed_at
    }

    public init(from decoder: any Decoder) throws {
        let campos = try decoder.container(keyedBy: Campo.self)
        title = try campos.decode(String.self, forKey: .title)
        // Os dois podem ser nulos, mas não podem faltar.
        content = try campos.decode(String?.self, forKey: .content)
        first_line = try campos.decode(String.self, forKey: .first_line)
        notebook_id = try campos.decode(String?.self, forKey: .notebook_id)
        archived = try campos.decode(Bool.self, forKey: .archived)
        created_at = try campos.decode(String.self, forKey: .created_at)
        changed_at = try campos.decode(String.self, forKey: .changed_at)
    }

    /// O motor distingue o nulo do campo que falta: os opcionais saem sempre.
    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(title, forKey: .title)
        try campos.encode(content, forKey: .content)
        try campos.encode(first_line, forKey: .first_line)
        try campos.encode(notebook_id, forKey: .notebook_id)
        try campos.encode(archived, forKey: .archived)
        try campos.encode(created_at, forKey: .created_at)
        try campos.encode(changed_at, forKey: .changed_at)
    }

    var valido: Bool {
        title.unicodeScalars.count <= 200 && first_line.unicodeScalars.count <= 200
            && (content?.utf8.count ?? 0) <= Self.maiorDocumento
            && notebook_id.map {
                $0.range(of: Self.identificador, options: .regularExpression) != nil
            } != false
    }
}

/// Um texto que o serviço guardou à parte porque a nota tinha mudado, até a pessoa escolher.
public struct VersaoEmCopia: Codable, Sendable {
    public let note_id: String
    public let title: String
    public let content: String?
    public let written_channel: String
    public let created_at: String

    private static let identificador = #"\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z"#
    private static let maiorDocumento = 180 * 1024

    private enum Campo: String, CodingKey {
        case note_id, title, content, written_channel, created_at
    }

    public init(from decoder: any Decoder) throws {
        let campos = try decoder.container(keyedBy: Campo.self)
        note_id = try campos.decode(String.self, forKey: .note_id)
        title = try campos.decode(String.self, forKey: .title)
        content = try campos.decode(String?.self, forKey: .content)
        written_channel = try campos.decode(String.self, forKey: .written_channel)
        created_at = try campos.decode(String.self, forKey: .created_at)
    }

    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(note_id, forKey: .note_id)
        try campos.encode(title, forKey: .title)
        try campos.encode(content, forKey: .content)
        try campos.encode(written_channel, forKey: .written_channel)
        try campos.encode(created_at, forKey: .created_at)
    }

    var valido: Bool {
        note_id.range(of: Self.identificador, options: .regularExpression) != nil
            && title.unicodeScalars.count <= 200
            && (content?.utf8.count ?? 0) <= Self.maiorDocumento
    }
}
