import CryptoKit
import Foundation

/// O diretório nasce exclusivamente para este retrato. LocalKey.create se recusa
/// a substituir a chave, mesmo que o chamador erre o caminho.
package enum LocalRebuild {
    package static func accepts(_ id: String, value: Data) -> Bool {
        if id == LinhasDoMotor.revisao {
            return value.count == 36 && UUID(uuidString: String(decoding: value, as: UTF8.self)) != nil
        }
        return ArmazemDoMotor.linhaValida(id) &&
            (try? JSONSerialization.jsonObject(with: value)) is [String: Any]
    }

    package typealias Insert = (String, String, Data) throws -> Void

    package static func write(in directory: URL, from source: (Insert) throws -> Void) throws {
        let key = try LocalKey.create(directory)
        let bank = try BancoLocal(arquivo: directory.appendingPathComponent("local.sqlite"),
                                  titular: "local", chave: key, tabela: .motor, criarPasta: false)
        try bank.transacao {
            try source { table, id, value in
                switch table {
                case "records": try bank.gravar(value, id: id)
                case "local_photos": try bank.insertRestoredPhoto(id: id, data: value)
                default: throw LocalDatabase.Issue.future
                }
            }
        }
        _ = try ArmazemDoMotor(local: bank, novo: false)
    }
}
