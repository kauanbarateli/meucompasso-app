import CryptoKit
import Foundation
import SQLite3
import ShellKit

public enum FalhaDoBancoLocal: Error {
    case sqlite(Int32)
    case esquema(Int)
    case cifra

    public var semEspaco: Bool {
        if case .sqlite(let codigo) = self { return (codigo & 0xff) == SQLITE_FULL }
        return false
    }

    var arquivoDanificado: Bool {
        switch self {
        case .sqlite(let codigo):
            return [SQLITE_CORRUPT, SQLITE_NOTADB].contains(codigo & 0xff)
        case .cifra: return true
        case .esquema: return false
        }
    }
}

public enum TabelaLocal: String {
    case copia
    case pendencias
    case motor
}

public struct RegistroCifradoLido {
    public let id: String
    public let dados: Data
}

public struct LeituraDoBancoLocal {
    public let registros: [RegistroCifradoLido]
    public let ilegiveis: Int
}

/// A conexão pertence ao coordenador que a abriu. Chamadas concorrentes ao mesmo banco
/// passam pela mesma fila do coordenador.
public final class BancoLocal {
    private static let versao = 1
    private let conexao: OpaquePointer
    private let chave: SymmetricKey
    let titular: String
    private let contexto: Data
    private var photosReady = false

    public convenience init(arquivo: URL, titular: String, chave: SymmetricKey, tabela: TabelaLocal) throws {
        try self.init(arquivo: arquivo, titular: titular, chave: chave, tabela: tabela, criarPasta: true)
    }

    init(arquivo: URL, titular: String, chave: SymmetricKey, tabela: TabelaLocal, criarPasta: Bool,
         exigirExistente: Bool = false) throws {
        self.chave = chave
        self.titular = titular
        self.contexto = Data("\(titular)\u{0}\(tabela.rawValue)\u{0}records\u{0}\(Self.versao)\u{0}".utf8)

        var endereco = arquivo
        if !exigirExistente { try Self.prepararArquivo(&endereco, criarPasta: criarPasta) }
        var aberta: OpaquePointer?
        let status = sqlite3_open_v2(arquivo.path, &aberta, SQLITE_OPEN_READWRITE, nil)
        guard status == SQLITE_OK, let aberta else {
            sqlite3_close(aberta)
            throw FalhaDoBancoLocal.sqlite(status)
        }
        conexao = aberta
        sqlite3_busy_timeout(conexao, 1_000)
        if exigirExistente {
            // A base única nunca vira uma nova por acidente, nem recebe migração de versão desconhecida.
            try executar("PRAGMA temp_store = MEMORY; PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL;")
            try migrar(permitirCriacao: false)
        } else {
            try executar("PRAGMA journal_mode = DELETE; PRAGMA temp_store = MEMORY; PRAGMA trusted_schema = OFF;")
            try migrar(permitirCriacao: true)
        }
    }

    deinit { sqlite3_close(conexao) }

    private static func prepararArquivo(_ arquivo: inout URL, criarPasta: Bool) throws {
        let arquivos = FileManager.default
        var pasta = arquivo.deletingLastPathComponent()
        if criarPasta {
            try arquivos.createDirectory(
                at: pasta, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
        }
        var atributos = URLResourceValues()
        atributos.isExcludedFromBackup = true
        try pasta.setResourceValues(atributos)
        if !arquivos.fileExists(atPath: arquivo.path) {
            guard arquivos.createFile(atPath: arquivo.path, contents: nil,
                                      attributes: [.posixPermissions: 0o600]) else {
                throw FalhaDoBancoLocal.sqlite(SQLITE_CANTOPEN)
            }
        }
        try arquivo.setResourceValues(atributos)
    }

    /// A conta de pendências sobrevive à perda da chave. Não abre os corpos.
    static func contar(arquivo: URL, soFilaDoMotor: Bool = false) throws -> Int {
        var conexao: OpaquePointer?
        let status = sqlite3_open_v2(arquivo.path, &conexao, SQLITE_OPEN_READONLY, nil)
        defer { sqlite3_close(conexao) }
        guard status == SQLITE_OK else { throw FalhaDoBancoLocal.sqlite(status) }
        var consulta: OpaquePointer?
        let sql = soFilaDoMotor
            ? "SELECT count(*) FROM records WHERE id >= 'fila.' AND id < 'fila.~'"
            : "SELECT count(*) FROM records"
        let preparo = sqlite3_prepare_v2(conexao, sql, -1, &consulta, nil)
        defer { sqlite3_finalize(consulta) }
        guard preparo == SQLITE_OK else { throw FalhaDoBancoLocal.sqlite(preparo) }
        let passo = sqlite3_step(consulta)
        guard passo == SQLITE_ROW else { throw FalhaDoBancoLocal.sqlite(passo) }
        return Int(sqlite3_column_int64(consulta, 0))
    }

    private func preparar(_ sql: String) throws -> OpaquePointer {
        var consulta: OpaquePointer?
        try conferir(sqlite3_prepare_v2(conexao, sql, -1, &consulta, nil))
        guard let consulta else { throw FalhaDoBancoLocal.sqlite(SQLITE_MISUSE) }
        return consulta
    }

    private func conferir(_ status: Int32, esperado: Int32 = SQLITE_OK) throws {
        guard status == esperado else { throw FalhaDoBancoLocal.sqlite(status) }
    }

    private func executar(_ sql: String) throws {
        try conferir(sqlite3_exec(conexao, sql, nil, nil, nil))
    }

    public func transacao<T>(_ trabalho: () throws -> T) throws -> T {
        try transacao(inicio: "BEGIN IMMEDIATE", trabalho)
    }

    func leituraConsistente<T>(_ trabalho: () throws -> T) throws -> T {
        try transacao(inicio: "BEGIN", trabalho)
    }

    #if PROVA_LOCAL
    private var confirmed = 0
    /// Quantas gravações confirmar antes de encerrar o processo no meio da seguinte:
    /// `interrupt` são 40 linhas de prova; `golpe-<k>-<n>`, k comandos reais de Tarefas.
    private static let strike: Int? = {
        let mode = CommandLine.arguments.dropFirst().first ?? ""
        if mode == "interrupt" { return 40 }
        guard mode.hasPrefix("golpe-") else { return nil }
        return Int(mode.split(separator: "-")[1])
    }()
    #endif

    private func transacao<T>(inicio: String, _ trabalho: () throws -> T) throws -> T {
        try executar(inicio)
        do {
            let resultado = try trabalho()
            #if PROVA_LOCAL
            if inicio == "BEGIN IMMEDIATE", let strike = Self.strike {
                if confirmed == strike {
                    try conferir(sqlite3_db_cacheflush(conexao))
                    FileHandle.standardOutput.write(Data("\(strike) ACK, \(strike + 1) antes de COMMIT\n".utf8))
                    _ = kill(getpid(), SIGKILL)
                }
                confirmed += 1
            }
            #endif
            try executar("COMMIT")
            return resultado
        } catch {
            try? executar("ROLLBACK")
            throw error
        }
    }

    private func migrar(permitirCriacao: Bool) throws {
        let consulta = try preparar("PRAGMA user_version")
        defer { sqlite3_finalize(consulta) }
        try conferir(sqlite3_step(consulta), esperado: SQLITE_ROW)
        let versao = Int(sqlite3_column_int(consulta, 0))
        switch versao {
        case Self.versao:
            return
        case 0 where permitirCriacao:
            try transacao {
                try executar("""
                    CREATE TABLE IF NOT EXISTS records (
                        id TEXT NOT NULL PRIMARY KEY,
                        body BLOB NOT NULL
                    );
                    PRAGMA user_version = 1;
                    """)
            }
        default:
            throw FalhaDoBancoLocal.esquema(versao)
        }
    }

    private enum Table: String { case records, local_photos }

    private func autenticar(_ id: String, table: Table) -> Data {
        var dados = contexto
        if table == .local_photos { dados.append(contentsOf: "photos\u{0}".utf8) }
        dados.append(contentsOf: id.utf8)
        return dados
    }

    public func gravar(_ dados: Data, id: String) throws {
        try save(dados, id: id, table: .records)
    }

    private func save(_ dados: Data, id: String, table: Table) throws {
        let selado = try AES.GCM.seal(dados, using: chave, authenticating: autenticar(id, table: table))
        guard let combinado = selado.combined else { throw FalhaDoBancoLocal.cifra }
        let consulta = try preparar("""
            INSERT INTO \(table.rawValue) (id, body) VALUES (?, ?)
            ON CONFLICT (id) DO UPDATE SET body = excluded.body
            """)
        defer { sqlite3_finalize(consulta) }
        let transitorio = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        try vincular([id], a: consulta)
        try combinado.withUnsafeBytes {
            try conferir(sqlite3_bind_blob64(consulta, 2, $0.baseAddress, UInt64($0.count), transitorio))
        }
        try conferir(sqlite3_step(consulta), esperado: SQLITE_DONE)
    }

    private func vincular(_ valores: [String], a consulta: OpaquePointer) throws {
        let transitorio = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for (i, valor) in valores.enumerated() {
            guard !valor.utf8.contains(0) else { throw FalhaDoBancoLocal.sqlite(SQLITE_MISMATCH) }
            try conferir(sqlite3_bind_text(consulta, Int32(i + 1), valor, -1, transitorio))
        }
    }

    func procurar(id: String) throws -> Data? {
        let leitura = try ler("SELECT id, body FROM records WHERE id = ?", valores: [id])
        guard leitura.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
        return leitura.registros.first?.dados
    }

    func apagar(id: String) throws {
        try apagar("DELETE FROM records WHERE id = ?", valores: [id])
    }

    func apagar(prefixo: String) throws {
        try apagar("DELETE FROM records WHERE id >= ? AND id < ?", valores: [prefixo, prefixo + "~"])
    }

    private func apagar(_ comando: String, valores: [String]) throws {
        let consulta = try preparar(comando)
        defer { sqlite3_finalize(consulta) }
        try vincular(valores, a: consulta)
        try conferir(sqlite3_step(consulta), esperado: SQLITE_DONE)
    }

    public func ler(prefixo: String? = nil) throws -> LeituraDoBancoLocal {
        if let prefixo {
            return try ler("SELECT id, body FROM records WHERE id >= ? AND id < ?", valores: [prefixo, prefixo + "~"])
        }
        return try ler("SELECT id, body FROM records", valores: [])
    }

    func lerPagina(depois: String?, excluindo: String, maximo: Int, limiteDeBytes: Int) throws -> LeituraDoBancoLocal {
        try ler("SELECT id, body FROM records WHERE id > ? AND id <> ? ORDER BY id LIMIT ?",
                valores: [depois ?? "", excluindo, String(maximo)], byteLimit: limiteDeBytes)
    }

    private func ler(_ comando: String, valores: [String], byteLimit: Int = .max,
                     table: Table = .records) throws -> LeituraDoBancoLocal {
        var remaining = byteLimit
        let consulta = try preparar(comando)
        defer { sqlite3_finalize(consulta) }
        try vincular(valores, a: consulta)
        var registros: [RegistroCifradoLido] = []
        var ilegiveis = 0
        while true {
            let status = sqlite3_step(consulta)
            if status == SQLITE_DONE { break }
            try conferir(status, esperado: SQLITE_ROW)
            guard let texto = sqlite3_column_text(consulta, 0),
                  let inicio = sqlite3_column_blob(consulta, 1) else {
                ilegiveis += 1
                continue
            }
            let id = String(cString: texto)
            let corpo = Data(bytes: inicio, count: Int(sqlite3_column_bytes(consulta, 1)))
            do {
                let selado = try AES.GCM.SealedBox(combined: corpo)
                let aberto = try AES.GCM.open(selado, using: chave, authenticating: autenticar(id, table: table))
                registros.append(RegistroCifradoLido(id: id, dados: aberto))
                // Se a primeira linha exceder o teto, ainda precisamos saber se há
                // outra depois dela para devolver o cursor de continuação.
                remaining -= aberto.count + id.utf8.count
                if remaining < 0 && registros.count > 1 { break }
            } catch {
                ilegiveis += 1
            }
        }
        return LeituraDoBancoLocal(registros: registros, ilegiveis: ilegiveis)
    }
}

// A tabela só existe no banco do app sem conta. Suas imagens nunca entram nas páginas do motor.
extension BancoLocal {
    private func preparePhotos() throws {
        guard !photosReady else { return }
        try executar("CREATE TABLE IF NOT EXISTS local_photos (id TEXT NOT NULL PRIMARY KEY, body BLOB NOT NULL)")
        photosReady = true
    }

    private func photoRow(_ id: String) throws -> Data? {
        let result = try ler("SELECT id, body FROM local_photos WHERE id = ?", valores: [id], table: .local_photos)
        guard result.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
        return result.registros.first?.dados
    }

    func photoID(_ slot: PhotoSlot) throws -> UUID? {
        try preparePhotos()
        guard let data = try photoRow(slot.key) else { return nil }
        guard let id = RotaDaCapa.photoID(String(decoding: data, as: UTF8.self)) else { throw FalhaDoBancoLocal.cifra }
        return id
    }

    // Uma consulta de referências por estante. Os bytes continuam nas rotas privadas.
    func bookPhotos() throws -> [String: String] {
        try preparePhotos()
        let rows = try ler("SELECT id, body FROM local_photos WHERE id GLOB 'book.*'",
                           valores: [], table: .local_photos)
        guard rows.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
        var result: [String: String] = [:]
        for row in rows.registros {
            let owner = String(row.id.dropFirst(5))
            let photo = String(decoding: row.dados, as: UTF8.self)
            guard RotaDaCapa.photoID(owner) != nil, RotaDaCapa.photoID(photo) != nil
            else { throw FalhaDoBancoLocal.cifra }
            result[owner] = photo
        }
        return result
    }

    func photoBytes(_ id: UUID) throws -> Data? {
        try preparePhotos()
        return try photoRow(id.uuidString.lowercased())
    }

    // Só esvaziar remove definitivamente uma linha já excluída. Uma carga,
    // uma foto antiga sem projeto ou um recibo isolado não comprovam isso.
    func excludedProjects(in changes: [[String: Any]]) throws -> Set<UUID> {
        guard !changes.contains(where: { $0["tipo"] as? String == "publicar_carga" }) else { return [] }
        let prefix = "copia.projeto~"
        var ids = Set<UUID>()
        for change in changes where change["tipo"] as? String == "apagar" {
            guard let key = change["id"] as? String, key.hasPrefix(prefix),
                  let project = RotaDaCapa.photoID(String(key.dropFirst(prefix.count))),
                  let data = try procurar(id: key),
                  let row = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  row["type"] as? String == "projeto", row["entity_id"] as? String == project.uuidString.lowercased(),
                  let fields = row["fields"] as? [String: Any],
                  let date = fields["deleted_at"] as? String, !date.isEmpty else { continue }
            ids.insert(project)
        }
        return ids
    }

    // Guardamos a situação anterior porque editar e restaurar também regravam a linha.
    func removableBooks(in changes: [[String: Any]]) throws -> Set<UUID> {
        guard !changes.contains(where: { $0["tipo"] as? String == "publicar_carga" }) else { return [] }
        var books = Set<UUID>()
        for change in changes {
            guard change["tipo"] as? String == "apagar",
                  let key = change["id"] as? String, key.hasPrefix("copia.obra~"),
                  let id = RotaDaCapa.photoID(String(key.dropFirst("copia.obra~".count))),
                  !books.contains(id), let data = try procurar(id: key),
                  let row = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  row["type"] as? String == "obra", row["entity_id"] as? String == id.uuidString.lowercased(),
                  let fields = row["fields"] as? [String: Any], fields["kind"] as? String == "book"
            else { continue }
            let deleted = (fields["deleted_at"] as? String)?.isEmpty == false
            let undo = fields["deleted_at"] is NSNull && row["version"] as? Int == 1
            if deleted || undo { books.insert(id) }
        }
        return books
    }

    func removeBookPhoto(_ owner: UUID) throws {
        let id = owner.uuidString.lowercased()
        guard try procurar(id: "copia.obra~" + id) == nil,
              try procurar(id: "copia." + id) == nil else { return }
        try clearPhoto(.book(owner))
    }

    func removePurgedPhoto(_ project: UUID) throws {
        let id = project.uuidString.lowercased()
        guard try procurar(id: "copia.projeto~" + id) == nil, try procurar(id: "copia." + id) == nil else { return }
        try clearPhoto(.project(project))
    }

    private func clearPhoto(_ slot: PhotoSlot) throws {
        guard let current = try photoID(slot) else { return }
        try apagar("DELETE FROM local_photos WHERE id = ?", valores: [slot.key])
        try apagar("DELETE FROM local_photos WHERE id = ?", valores: [current.uuidString.lowercased()])
    }

    func replacePhoto(_ slot: PhotoSlot, previous: UUID?, with photo: LocalPhoto?) throws {
        try preparePhotos()
        try transacao {
            let current = try photoID(slot)
            guard previous == current else { throw PhotoIssue.changed }
            if let photo {
                let key = photo.id.uuidString.lowercased()
                guard try photoRow(key) == nil else { throw PhotoIssue.changed }
                try save(photo.data, id: key, table: .local_photos)
                try save(Data(key.utf8), id: slot.key, table: .local_photos)
            } else {
                try apagar("DELETE FROM local_photos WHERE id = ?", valores: [slot.key])
            }
            // A referência e os bytes mudam juntos. Uma interrupção antes do COMMIT restaura os dois.
            if let current {
                try apagar("DELETE FROM local_photos WHERE id = ?", valores: [current.uuidString.lowercased()])
            }
            #if PROVA_LOCAL
            if CommandLine.arguments.dropFirst().first == "photoCrash", previous != nil, photo != nil {
                try conferir(sqlite3_db_cacheflush(conexao))
                FileHandle.standardOutput.write(Data("foto antes de COMMIT\n".utf8))
                _ = kill(getpid(), SIGKILL)
            }
            #endif
        }
    }

    // Na restauração, cada linha deve ser inédita e usar o mesmo contexto da foto normal.
    func insertRestoredPhoto(id: String, data: Data) throws {
        try preparePhotos()
        guard try photoRow(id) == nil else { throw FalhaDoBancoLocal.cifra }
        try save(data, id: id, table: .local_photos)
    }
}
