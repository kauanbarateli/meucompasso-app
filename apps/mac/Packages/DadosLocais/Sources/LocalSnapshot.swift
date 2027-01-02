import CryptoKit
import Darwin
import Foundation
import SQLite3

/// A conexão da janela continua gravável. O retrato temporário do SQLite ainda tem
/// os corpos cifrados. Só as linhas autenticadas saem, para receber a cifra da cópia.
package enum LocalSnapshot {
    package static func read(directory: URL, captured: () throws -> Void = {},
                             visit: (String, String, Data) throws -> Void) throws {
        let file = directory.appendingPathComponent("local.sqlite")
        var info = stat()
        guard lstat(directory.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR,
              info.st_uid == geteuid(), info.st_mode & 0o077 == 0,
              lstat(file.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              info.st_uid == geteuid(), info.st_mode & 0o077 == 0, info.st_nlink == 1
        else { throw LocalDatabase.Issue.unreadable }
        let key = try LocalKey.read(directory)
        var source: OpaquePointer?
        var copy: OpaquePointer?
        defer {
            sqlite3_close(copy)
            sqlite3_close(source)
        }
        // O macOS pode entregar /var pelo atalho do sistema. Resolva só os pais,
        // sem autorizar um link no lugar de local.sqlite.
        guard let root = realpath(directory.path, nil) else { throw LocalDatabase.Issue.unreadable }
        defer { free(root) }
        let path = String(cString: root) + "/local.sqlite"
        try check(sqlite3_open_v2(path, &source, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOFOLLOW, nil))
        try check(sqlite3_open_v2("", &copy, SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE, nil))
        try check(sqlite3_busy_timeout(source, 1_000))
        try check(sqlite3_exec(copy, "PRAGMA trusted_schema=OFF", nil, nil, nil))
        guard let job = sqlite3_backup_init(copy, "main", source, "main")
        else { throw LocalDatabase.Issue.unreadable }
        let until = ContinuousClock.now + .seconds(60)
        var status: Int32
        repeat {
            status = sqlite3_backup_step(job, 256)
            if status == SQLITE_BUSY || status == SQLITE_LOCKED { sqlite3_sleep(10) }
        } while [SQLITE_OK, SQLITE_BUSY, SQLITE_LOCKED].contains(status) && ContinuousClock.now < until
        let done = sqlite3_backup_finish(job)
        try check(done)
        guard status == SQLITE_DONE else { throw LocalDatabase.Issue.unreadable }
        try captured()

        func query(_ sql: String, _ row: (OpaquePointer, String) throws -> Void) throws {
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            try check(sqlite3_prepare_v2(copy, sql, -1, &statement, nil))
            guard let statement else { throw LocalDatabase.Issue.unreadable }
            while true {
                let result = sqlite3_step(statement)
                if result == SQLITE_DONE { break }
                guard result == SQLITE_ROW, let text = sqlite3_column_text(statement, 0),
                      let value = String(bytes: UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(statement, 0))),
                                         encoding: .utf8), !value.utf8.contains(0)
                else { throw LocalDatabase.Issue.unreadable }
                try row(statement, value)
            }
        }
        var checks: [String] = []
        for sql in ["PRAGMA user_version", "PRAGMA quick_check"] {
            try query(sql) { _, value in checks.append(value) }
        }
        guard checks == ["1", "ok"] else { throw LocalDatabase.Issue.unreadable }
        var tables = Set<String>()
        try query("SELECT name FROM sqlite_schema WHERE type='table'") { _, name in tables.insert(name) }
        guard tables == ["records"] || tables == ["records", "local_photos"]
        else { throw LocalDatabase.Issue.future }

        var required: Set<String> = ["marcos", "revisao"]
        for table in ["records", "local_photos"] where tables.contains(table) {
            // Mesmo contexto do BancoLocal. Também entende as referências e fotos do MS-115.
            var prefix = Data("local\u{0}motor\u{0}records\u{0}1\u{0}".utf8)
            if table == "local_photos" { prefix.append(contentsOf: "photos\u{0}".utf8) }
            try query("SELECT id, body FROM \(table) ORDER BY id") { statement, id in
                guard !id.isEmpty, let bytes = sqlite3_column_blob(statement, 1) else {
                    throw LocalDatabase.Issue.unreadable
                }
                let data = Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 1)))
                let box = try AES.GCM.SealedBox(combined: data)
                let plain = try AES.GCM.open(box, using: key, authenticating: prefix + Data(id.utf8))
                if table == "records" { required.remove(id) }
                try visit(table, id, plain)
            }
        }
        guard required.isEmpty else { throw LocalDatabase.Issue.unreadable }
    }

    private static func check(_ status: Int32) throws {
        guard status == SQLITE_OK else { throw FalhaDoBancoLocal.sqlite(status) }
    }
}
