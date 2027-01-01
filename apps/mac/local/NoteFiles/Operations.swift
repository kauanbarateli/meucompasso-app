import Foundation
import ShellKit

// A identidade da pasta é conferida de novo ao trocar de página. Cada cursor
// pertence a uma única leitura e é consumido uma única vez.
actor NoteOperations {
    private var pending: (FileIdentity, ArraySlice<NoteInfo>, String)?
    private var previous: [String: Stamp]?
    private var watching = false

    func changed(_ folder: NoteFolder?) -> Bool {
        let current = try? folder?.inventory()
        defer {
            previous = current
            watching = true
        }
        return watching && previous != current
    }

    func reset() {
        pending = nil
        previous = nil
        watching = false
    }

    func run(_ request: NoteRequest, in folder: NoteFolder) throws -> ResultadoDoServico {
        switch request {
        case .list(let token):
            let rows: ArraySlice<NoteInfo>
            if let token {
                guard let (identity, rest, cursor) = pending, identity == folder.identity,
                      cursor == token else { throw NoteError.changed }
                _ = try folder.root()
                rows = rest
            } else {
                rows = try folder.list()[...]
            }
            let page = rows.prefix(100)
            let rest = rows.dropFirst(page.count)
            let next = UUID().uuidString.lowercased()
            pending = rest.isEmpty ? nil : (folder.identity, rest, next)
            let entries: [[String: Any]] = page.map {
                ["caminho": $0.caminho, "soma": $0.soma, "bytes": $0.bytes]
            }
            return try response(["arquivos": entries, "proxima": rest.isEmpty ? NSNull() as Any : next])
        case .read(let path, let offset, let expected):
            let content = try folder.read(path, offset: offset)
            if let expected, expected != content.hash { throw NoteError.changed }
            return try response(["conteudo": content.block.base64EncodedString(),
                                 "soma": content.hash, "bytes": content.stamp.size])
        case .write(let path, let data, let expected):
            return try response(["soma": folder.write(path, data: data, expected: expected)])
        case .move(let path, let target, let hash):
            try folder.move(path, to: target, expected: hash)
        case .delete(let path, let hash):
            try folder.delete(path, expected: hash)
        default: throw NoteError.invalid
        }
        return .dados(Data("null".utf8))
    }
}

func response(_ fields: [String: Any]) throws -> ResultadoDoServico {
    .dados(try JSONSerialization.data(withJSONObject: fields, options: .withoutEscapingSlashes))
}
