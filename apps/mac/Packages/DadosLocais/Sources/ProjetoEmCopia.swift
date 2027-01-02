import Foundation
import ShellKit

private let identificadorDoProjeto = #"\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z"#

private func ehIdentificador(_ valor: String) -> Bool {
    Expressao.casa(valor, identificadorDoProjeto)
}

/// Um projeto na cópia: o nome, se está arquivado e a data em que nasceu.
public struct ProjetoEmCopia: Codable, Sendable {
    public let name: String
    public let archived: Bool
    /// Os identificadores da capa: a imagem não vai para a cópia.
    public let cover_id: String?
    public let cover_scene: String?
    public let pending_cover_id: String?
    public let created_at: String

    var valido: Bool {
        !name.isEmpty && name.unicodeScalars.count <= 200 && !created_at.isEmpty
            && cover_scene.map(CenasDeCapa.todas.contains) != false
            && cover_id.map(ehIdentificador) != false && pending_cover_id.map(ehIdentificador) != false
    }
}

/// O projeto de uma tarefa, com o identificador dela. Sem projeto, a linha ainda diz a versão.
public struct VinculoDaTarefaEmCopia: Codable, Sendable {
    public let project: String?

    private enum Campo: String, CodingKey { case project }

    public init(from decoder: any Decoder) throws {
        let campos = try decoder.container(keyedBy: Campo.self)
        // Pode ser nulo, mas não pode faltar.
        project = try campos.decode(String?.self, forKey: .project)
    }

    public func encode(to encoder: any Encoder) throws {
        var campos = encoder.container(keyedBy: Campo.self)
        try campos.encode(project, forKey: .project)
    }

    var valido: Bool { project.map(ehIdentificador) != false }
}

/// A ligação de um projeto a um registro de outro módulo: tipo e identificador, nunca o título.
public struct VinculoEmCopia: Codable, Sendable {
    public let project: String
    public let kind: String
    public let target: String
    public let created_at: String

    // Tipo que este app não conhece é aceito e guardado: a tela o mostra sem nome.
    var valido: Bool {
        ehIdentificador(project) && ehIdentificador(target)
            && Expressao.casa(kind, #"\A[a-z][a-z_]{0,39}\z"#)
            && !created_at.isEmpty
    }
}
