import Foundation
import SQLite3
import Security

@_silgen_name("sqlite3_key") func sqlite3Key(_ db: OpaquePointer?, _ key: UnsafeRawPointer?, _ count: Int32) -> Int32

enum Falha: Error { case sqlite(Int32), aleatorio, resultado }
func abrir(_ url: URL, chave: Data) throws -> OpaquePointer? {
    var db: OpaquePointer?
    guard sqlite3_open(url.path, &db) == SQLITE_OK else { throw Falha.sqlite(sqlite3_errcode(db)) }
    do {
        guard sqlite3_exec(db, "PRAGMA cipher='chacha20'", nil, nil, nil) == SQLITE_OK else { throw Falha.sqlite(sqlite3_errcode(db)) }
        guard chave.withUnsafeBytes({ sqlite3Key(db, $0.baseAddress, Int32($0.count)) }) == SQLITE_OK else { throw Falha.sqlite(sqlite3_errcode(db)) }
        return db
    } catch { sqlite3_close(db); throw error }
}
func executar(_ db: OpaquePointer?, _ sql: String) throws {
    guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw Falha.sqlite(sqlite3_errcode(db)) }
}
func consultar(_ db: OpaquePointer?) throws -> Int {
    var stmt: OpaquePointer?
    guard sqlite3_prepare_v2(db, "SELECT count(*) FROM dados", -1, &stmt, nil) == SQLITE_OK else { throw Falha.sqlite(sqlite3_errcode(db)) }
    defer { sqlite3_finalize(stmt) }
    guard sqlite3_step(stmt) == SQLITE_ROW else { throw Falha.sqlite(sqlite3_errcode(db)) }
    return Int(sqlite3_column_int(stmt, 0))
}
func medir() throws {
    let pasta = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let id = UUID().uuidString
    let arquivos = ["senha", "raw"].map { pasta.appendingPathComponent("chave-\(id)-\($0).sqlite") }
    defer { for arquivo in arquivos { try? FileManager.default.removeItem(at: arquivo) } }
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw Falha.aleatorio }
    let senha = Data(bytes)
    let hexadecimal = bytes.map { String(format: "%02x", $0) }.joined()
    let raw = Data(("raw:hex:" + hexadecimal).utf8)
    let chaves = [senha, raw]
    for i in 0...1 {
        let db = try abrir(arquivos[i], chave: chaves[i])
        try executar(db, "CREATE TABLE dados(valor INTEGER); INSERT INTO dados VALUES(1);")
        sqlite3_close(db)
    }
    var tempos: [[Double]] = [[], []]
    for rodada in 0..<10 {
        let ordem = rodada.isMultiple(of: 2) ? [0, 1] : [1, 0]
        for i in ordem {
            let inicio = DispatchTime.now().uptimeNanoseconds
            let db = try abrir(arquivos[i], chave: chaves[i])
            let total = try consultar(db)
            sqlite3_close(db)
            guard total == 1 else { throw Falha.resultado }
            tempos[i].append(Double(DispatchTime.now().uptimeNanoseconds - inicio) / 1_000_000)
        }
    }
    var errada = bytes
    errada[0] ^= 1
    let db = try abrir(arquivos[1], chave: Data(("raw:hex:" + errada.map { String(format: "%02x", $0) }.joined()).utf8))
    var recusada = false
    do { _ = try consultar(db) } catch { recusada = true }
    sqlite3_close(db)
    guard recusada else { throw Falha.resultado }
    for i in 0...1 {
        let ordenados = tempos[i].sorted()
        let mediana = (ordenados[4] + ordenados[5]) / 2
        print("\(i == 0 ? "senha" : "raw") n=10 primeira_ms=\(tempos[i][0]) mediana_ms=\(mediana) pior_ms=\(ordenados[9])")
    }
    print("controle-chave-errada=recusada")
}
do { try medir() } catch { fputs("medicao falhou: \(error)\n", stderr); exit(1) }
