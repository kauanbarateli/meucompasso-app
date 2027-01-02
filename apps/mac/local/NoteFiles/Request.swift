import Foundation
import ShellKit

// Só o aplicativo sem conta inclui este decodificador. A ponte do app conectado
// continua recusando o tipo inteiro.
enum NoteRequest: Sendable {
    case status, choose, show
    case list(String?)
    case folders(String?)
    case createFolder(String)
    case renameFolder(String, String)
    case removeFolder(String)
    case openOutside(String)
    case read(String, Int, String?)
    case write(String, Data, String?)
    case move(String, String, String)
    case delete(String, String)
    case observe(String, Bool)

    init(_ fields: [String: Any]) throws {
        func exact(_ extra: String...) -> Bool {
            Set(fields.keys) == Set(["contract", "type", "action"] + extra)
        }
        func hex(_ value: Any?, length: Int) -> String? {
            guard let string = value as? String, string.utf8.count == length,
                  string.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
            else { return nil }
            return string
        }
        guard fields["contract"] as? String == Ponte.contrato,
              fields["type"] as? String == "notas",
              let action = fields["action"] as? String,
              fields.values.allSatisfy({ $0 is String || $0 is NSNumber || $0 is NSNull }),
              let raw = try? JSONSerialization.data(withJSONObject: fields, options: .withoutEscapingSlashes),
              raw.count <= Ponte.limite else { throw NoteError.invalid }
        let hash = hex(fields["soma"], length: 64)
        let absent = fields["soma"] is NSNull
        let path = fields["caminho"] as? String
        switch action {
        case "situacao" where exact(): self = .status
        case "escolher" where exact(): self = .choose
        case "mostrar" where exact(): self = .show
        case "listar", "pastas":
            guard exact("cursor") else { throw NoteError.invalid }
            let token = fields["cursor"] as? String
            guard fields["cursor"] is NSNull || token.flatMap(UUID.init(uuidString:)) != nil
            else { throw NoteError.invalid }
            self = action == "listar" ? .list(token) : .folders(token)
        case "criarPasta", "removerPasta":
            guard exact("nome"), let name = fields["nome"] as? String else { throw NoteError.invalid }
            self = action == "criarPasta" ? .createFolder(name) : .removeFolder(name)
        case "renomearPasta" where exact("nome", "novo"):
            guard let name = fields["nome"] as? String, let target = fields["novo"] as? String
            else { throw NoteError.invalid }
            self = .renameFolder(name, target)
        case "abrirFora" where exact("caminho"):
            guard let path else { throw NoteError.invalid }
            self = .openOutside(path)
        case "ler" where exact("caminho", "inicio", "soma"):
            guard let path, let number = fields["inicio"] as? NSNumber,
                  CFGetTypeID(number) != CFBooleanGetTypeID(),
                  let start = fields["inicio"] as? Int, start >= 0,
                  start == 0 ? absent : hash != nil else { throw NoteError.invalid }
            self = .read(path, start, hash)
        case "gravar" where exact("caminho", "conteudo", "soma"):
            guard let path, absent || hash != nil, let encoded = fields["conteudo"] as? String,
                  let bytes = Data(base64Encoded: encoded) else { throw NoteError.invalid }
            self = .write(path, bytes, hash)
        case "mover" where exact("caminho", "destino", "soma"):
            guard let path, let target = fields["destino"] as? String, let hash else { throw NoteError.invalid }
            self = .move(path, target, hash)
        case "apagar" where exact("caminho", "soma"):
            guard let path, let hash else { throw NoteError.invalid }
            self = .delete(path, hash)
        case "observar", "parar":
            guard exact("id"), let id = hex(fields["id"], length: 32) else { throw NoteError.invalid }
            self = .observe(id, action == "observar")
        default: throw NoteError.invalid
        }
    }
}

extension NoteError {
    var result: ResultadoDoServico {
        let message: String
        switch self {
        case .folder: message = "A pasta de notas não está disponível. Confira a pasta e o disco."
        case .missing: message = "A nota não está mais na pasta."
        case .changed: message = "A nota mudou ou o destino já existe. Leia de novo."
        case .invalid: message = "Confira o caminho e o pedido da nota."
        case .readOnly: message = "Confira a permissão de acesso e o limite de 512 KiB para editar notas."
        case .io: message = "O Mac não confirmou a operação nas notas. Confira a pasta."
        }
        return .falha(codigo: rawValue, mensagem: message)
    }
}
