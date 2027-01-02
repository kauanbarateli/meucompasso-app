import CryptoKit
import Darwin
import Foundation
import ShellKit

/// Um banco único do app local. Ausência do diretório inteiro é a única primeira abertura.
public final class LocalDatabase {
    public enum Issue: Error { case key, future, unreadable }

    private let bank: BancoLocal
    private let store: ArmazemDoMotor

    public init(directory: URL) throws {
        let parent = directory.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        var info = stat()
        if lstat(directory.path, &info) != 0 {
            guard errno == ENOENT else { throw Issue.unreadable }
            let stage = parent.appendingPathComponent(".local-\(UUID().uuidString)", isDirectory: true)
            guard mkdir(stage.path, 0o700) == 0 else { throw Issue.unreadable }
            // Se parar aqui, nunca se publica metade do par chave/banco.
            try Self.prepare(stage)
            guard renamex_np(stage.path, directory.path, UInt32(RENAME_EXCL)) == 0 else {
                throw Issue.unreadable
            }
        }
        guard lstat(directory.path, &info) == 0, info.st_uid == geteuid(),
              info.st_mode & S_IFMT == S_IFDIR, info.st_mode & 0o077 == 0 else { throw Issue.unreadable }
        let file = directory.appendingPathComponent("local.sqlite")
        guard lstat(file.path, &info) == 0, info.st_uid == geteuid(), info.st_nlink == 1,
              info.st_mode & S_IFMT == S_IFREG, info.st_mode & 0o077 == 0,
              info.st_size > 0 else { throw Issue.unreadable }
        let key = try LocalKey.read(directory)
        do {
            let bank = try BancoLocal(arquivo: file, titular: "local", chave: key, tabela: .motor,
                                      criarPasta: false, exigirExistente: true)
            self.bank = bank
            store = try ArmazemDoMotor(local: bank, novo: false)
        } catch FalhaDoBancoLocal.esquema(let version) where version > 1 {
            throw Issue.future
        } catch {
            throw Issue.unreadable
        }
    }

    private static func prepare(_ stage: URL) throws {
        let key = try LocalKey.create(stage)
        let file = stage.appendingPathComponent("local.sqlite")
        let bank = try BancoLocal(arquivo: file, titular: "local", chave: key, tabela: .motor, criarPasta: false)
        _ = try ArmazemDoMotor(local: bank, novo: true)
    }

    package func bookPhotos() throws -> [String: String] { try bank.bookPhotos() }

    package func photoID(_ slot: PhotoSlot) throws -> UUID? { try bank.photoID(slot) }

    package func photoBytes(_ id: UUID) throws -> Data? { try bank.photoBytes(id) }

    package func replacePhoto(_ slot: PhotoSlot, previous: UUID?, with photo: LocalPhoto?) throws {
        try bank.replacePhoto(slot, previous: previous, with: photo)
    }

    public func read(after: String?, revision: String?) throws -> Data {
        try store.pagina(depois: after, revisao: revision, fuso: TimeZone.current.identifier, maximo: 1_000)
    }

    public func write(_ changes: Data, revision: String) throws -> Data {
        try store.aplicar(changes, revisao: revision)
    }
}

// A miniatura do catálogo entra na mesma tabela cifrada da foto e no retrato de segurança.
// UUIDv8 estável, em espaço separado dos UUIDv4 que LocalPhoto gera para fotos privadas.
extension LocalDatabase {
    package static func catalogThumbnail(_ data: Data) throws -> Data {
        try ImagemParaRecorte(dados: data, limiteDeEntrada: 1_000_000).miniatura
    }

    private func coverKey(_ number: Int) throws -> UUID {
        guard RotaDaCapa.numeros.contains(number) else { throw PhotoIssue.invalid }
        var bytes = Array(SHA256.hash(data: Data("openlibrary/cover/\(number)".utf8)).prefix(16))
        bytes[6] = (bytes[6] & 15) | 128
        bytes[8] = (bytes[8] & 63) | 128
        return bytes.withUnsafeBytes { UUID(uuid: $0.loadUnaligned(as: uuid_t.self)) }
    }

    package func cover(_ number: Int) throws -> Data? {
        try bank.photoBytes(coverKey(number))
    }

    package func keepCover(_ number: Int, bytes: Data) throws {
        let id = try coverKey(number)
        guard try bank.photoBytes(id) == nil else { return }
        try bank.insertRestoredPhoto(id: id.uuidString.lowercased(), data: bytes)
    }
}
