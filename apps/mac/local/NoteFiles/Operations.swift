import Foundation
import ShellKit

// A identidade da pasta é conferida de novo ao trocar de página. Cada cursor
// pertence a uma única leitura e é consumido uma única vez.
private struct Pages<Row> {
    private var pending: (FileIdentity, ArraySlice<Row>, String)?

    mutating func page(_ token: String?, in folder: NoteFolder,
                       load: () throws -> [Row]) throws -> (ArraySlice<Row>, Any) {
        let rows: ArraySlice<Row>
        if let token {
            guard let (identity, rest, cursor) = pending, identity == folder.identity,
                  cursor == token else { throw NoteError.changed }
            _ = try folder.root()
            rows = rest
        } else {
            pending = nil
            rows = try load()[...]
        }
        let page = rows.prefix(100)
        let rest = rows.dropFirst(page.count)
        let next = UUID().uuidString.lowercased()
        pending = rest.isEmpty ? nil : (folder.identity, rest, next)
        return (page, rest.isEmpty ? NSNull() as Any : next)
    }
}

private enum InventoryRow {
    case file(NoteInfo)
    case folder(String)
    case inaccessible(String)
}

actor NoteOperations {
    private var files = Pages<InventoryRow>()
    private var folders = Pages<String>()
    private var previous: Inventory?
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
        files = Pages()
        folders = Pages()
        previous = nil
        watching = false
    }

    func run(_ request: NoteRequest, in folder: NoteFolder) throws -> ResultadoDoServico {
        switch request {
        case .list(let token):
            let (page, next) = try files.page(token, in: folder) {
                let snapshot = try folder.scan()
                return snapshot.files.map(InventoryRow.file) + snapshot.folders.map(InventoryRow.folder)
                    + snapshot.inaccessible.map(InventoryRow.inaccessible)
            }
            var entries = [[String: Any]]()
            var names = [String]()
            var blocked = [String]()
            for row in page {
                switch row {
                case .file(let file):
                    entries.append(["caminho": file.caminho, "soma": file.soma, "bytes": file.bytes,
                                    "modificado": file.modificado])
                case .folder(let path): names.append(path)
                case .inaccessible(let path): blocked.append(path)
                }
            }
            return try response(["arquivos": entries, "pastas": names, "inacessiveis": blocked, "proxima": next])
        case .folders(let token):
            let (page, next) = try folders.page(token, in: folder) {
                try folder.inventory().folders.sorted()
            }
            return try response(["pastas": Array(page), "proxima": next])
        case .createFolder(let name):
            try folder.createFolder(name)
        case .renameFolder(let name, let target):
            try folder.renameFolder(name, to: target)
        case .removeFolder(let name):
            try folder.removeFolder(name)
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
