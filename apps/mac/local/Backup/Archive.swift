import CryptoKit
import Foundation

enum Recovery {
    private static let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)

    // Base32 sem preenchimento. 32 bytes + três de conferência = 56 símbolos.
    static func text(_ key: SymmetricKey) -> String {
        var raw = key.withUnsafeBytes { Data($0) }
        raw.append(contentsOf: SHA256.hash(data: raw).prefix(3))
        var output = [UInt8]()
        var buffer = 0, bits = 0
        for byte in raw {
            buffer = (buffer << 8) | Int(byte)
            bits += 8
            while bits >= 5 {
                bits -= 5
                if output.count % 5 == 4 { output.append(45) }
                output.append(alphabet[(buffer >> bits) & 31])
            }
        }
        return String(decoding: output, as: UTF8.self)
    }

    static func parse(_ input: String) throws -> SymmetricKey {
        guard input.utf8.count <= 128, input.utf8.allSatisfy({ $0 < 128 }) else { throw BackupIssue.key }
        var raw = Data()
        var buffer = 0, bits = 0
        for symbol in input.uppercased().utf8 where ![9, 10, 13, 32, 45].contains(symbol) {
            guard let index = alphabet.firstIndex(of: symbol) else { throw BackupIssue.key }
            buffer = (buffer << 5) | index
            bits += 5
            if bits >= 8 {
                bits -= 8
                raw.append(UInt8(truncatingIfNeeded: buffer >> bits))
            }
        }
        guard bits == 0, raw.count == 35,
              SHA256.hash(data: raw.prefix(32)).prefix(3).elementsEqual(raw.suffix(3))
        else { throw BackupIssue.key }
        return SymmetricKey(data: raw.prefix(32))
    }
}

private func bigEndianBytes<T: FixedWidthInteger>(_ value: T) -> Data {
    withUnsafeBytes(of: value.bigEndian) { Data($0) }
}

struct BackupEntry: Codable, Equatable {
    enum Kind: String, Codable { case records, local_photos, notes, directory, file }
    let kind: Kind
    let name: String
    let bytes: Int64
    var modified: Int64?

    func validate() throws {
        guard bytes >= 0, !name.utf8.contains(0) else { throw BackupIssue.invalid }
        switch kind {
        case .notes:
            guard name.isEmpty, bytes == 0 else { throw BackupIssue.invalid }
        case .file, .directory:
            let parts = name.utf8.split(separator: 47, omittingEmptySubsequences: false)
            guard parts.allSatisfy({ !$0.isEmpty && !$0.elementsEqual([46]) && !$0.elementsEqual([46, 46]) }),
                  kind != .directory || bytes == 0 else { throw BackupIssue.invalid }
        case .records, .local_photos:
            guard !name.isEmpty else { throw BackupIssue.invalid }
        }
    }
}

/// Cada arquivo tem uma chave derivada própria. A ordem faz parte do contexto
/// autenticado, inclusive no bloco vazio que fecha o fluxo.
private struct Frames {
    static let magic = Data("MSBACKUP".utf8)
    static let schema = Data("records/1".utf8)
    static let limit = 1_048_576
    let header: Data
    let key: SymmetricKey
    var number: UInt64 = 0

    init(header: Data, recovery: SymmetricKey) {
        self.header = header
        key = HKDF<SHA256>.deriveKey(inputKeyMaterial: recovery, salt: header.suffix(32),
                                     info: header.prefix(9), outputByteCount: 32)
    }

    mutating func context(_ count: Int) throws -> (AES.GCM.Nonce, Data) {
        guard count <= Self.limit, number < UInt32.max else { throw BackupIssue.invalid }
        let counter = bigEndianBytes(number)
        number += 1
        let nonce = try AES.GCM.Nonce(data: Data(repeating: 0, count: 4) + counter)
        return (nonce, header + counter + bigEndianBytes(UInt32(count)))
    }
}

final class ArchiveWriter {
    private let file: FileHandle
    private var frames: Frames
    private var digest = SHA256()

    init(_ file: FileHandle, id: UUID, date: Int64, key: SymmetricKey, version: UInt8 = 2) throws {
        guard version == 1 || version == 2 else { throw BackupIssue.version }
        self.file = file
        let salt = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        let header = Frames.magic + Data([version]) + Data(id.uuidString.lowercased().utf8) + bigEndianBytes(date) + salt
        frames = Frames(header: header, recovery: key)
        try emit(header)
        if version == 2 { try seal(Frames.schema) }
    }

    private func emit(_ bytes: Data) throws {
        try file.write(contentsOf: bytes)
        digest.update(data: bytes)
    }

    private func seal(_ bytes: Data) throws {
        let (nonce, aad) = try frames.context(bytes.count)
        let box = try AES.GCM.seal(bytes, using: frames.key, nonce: nonce, authenticating: aad)
        try emit(bigEndianBytes(UInt32(bytes.count)))
        try emit(box.ciphertext)
        try emit(box.tag)
    }

    func append(_ entry: BackupEntry, read: (Int) throws -> Data = { _ in Data() }) throws {
        try entry.validate()
        try seal(JSONEncoder().encode(entry))
        var left = entry.bytes
        while left > 0 {
            let count = Int(min(left, Int64(Frames.limit)))
            let block = try read(count)
            guard block.count == count else { throw BackupIssue.changed }
            try seal(block)
            left -= Int64(count)
        }
    }

    func row(table: String, id: String, data: Data) throws {
        guard let kind = BackupEntry.Kind(rawValue: table), kind == .records || kind == .local_photos
        else { throw BackupIssue.database }
        var cursor = 0
        try append(BackupEntry(kind: kind, name: id, bytes: Int64(data.count))) { count in
            defer { cursor += count }
            return data.subdata(in: cursor..<(cursor + count))
        }
    }

    func finish() throws -> Data {
        try seal(Data())
        try file.synchronize()
        try file.close()
        return Data(digest.finalize())
    }
}

struct ArchiveHeader: Equatable, Sendable {
    let version: UInt8
    let id: UUID
    let date: Int64

    init(_ raw: Data) throws {
        guard raw.count >= 9, raw.starts(with: Frames.magic) else { throw BackupIssue.invalid }
        version = raw[8]
        guard version <= 2 else { throw BackupIssue.version }
        guard version >= 1, raw.count == 85,
              let uuid = UUID(uuidString: String(decoding: raw[9..<45], as: UTF8.self)),
              raw[9..<45].elementsEqual(uuid.uuidString.lowercased().utf8) else { throw BackupIssue.invalid }
        id = uuid
        date = Int64(bitPattern: raw[45..<53].reduce(UInt64(0)) { ($0 << 8) | UInt64($1) })
        guard (-8_640_000_000_000_000...8_640_000_000_000_000).contains(date) else { throw BackupIssue.invalid }
    }
}

enum ArchiveReader {
    // O consumidor do MS-94 só pode publicar a área provisória depois do retorno bem-sucedido.
    @discardableResult
    static func verify(_ file: FileHandle, id: UUID, key: SymmetricKey,
                       visit: (BackupEntry, Data) throws -> Void = { _, _ in }) throws -> Data {
        try read(file, id: id, key: key, draftDate: nil, visit: visit)
    }

    // O caminho de verificação normal nunca aceita EOF sem o fecho autenticado.
    // Só o recolhimento aceita que falte o próximo bloco inteiro, após pelo
    // menos um bloco autêntico. Um único byte sem autenticação impede a remoção.
    private struct DraftEnd: Error {}

    static func authenticDraft(_ file: FileHandle, id: UUID, date: Int64, key: SymmetricKey) -> Bool {
        do {
            _ = try read(file, id: id, key: key, draftDate: date, visit: { _, _ in })
            return true
        } catch is DraftEnd { return true }
        catch { return false }
    }

    private static func read(_ file: FileHandle, id: UUID, key: SymmetricKey, draftDate: Int64?,
                             visit: (BackupEntry, Data) throws -> Void) throws -> Data {
        var digest = SHA256()
        func take(_ size: Int, boundary: Bool = false) throws -> Data {
            var bytes = Data()
            while bytes.count < size {
                guard let part = try file.read(upToCount: size - bytes.count), !part.isEmpty
                else {
                    if draftDate != nil && boundary && bytes.isEmpty { throw DraftEnd() }
                    throw BackupIssue.truncated
                }
                bytes.append(part)
            }
            digest.update(data: bytes)
            return bytes
        }
        let header = try take(85)
        let metadata = try ArchiveHeader(header)
        guard metadata.id == id else { throw BackupIssue.invalid }
        if let draftDate, metadata.date != draftDate { throw BackupIssue.invalid }
        var frames = Frames(header: header, recovery: key)
        func next() throws -> Data {
            let length = try take(4, boundary: frames.number > 0).reduce(0) { ($0 << 8) | Int($1) }
            let (nonce, aad) = try frames.context(length)
            let body = try take(length)
            let tag = try take(16)
            do {
                let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: body, tag: tag)
                return try AES.GCM.open(box, using: frames.key, authenticating: aad)
            } catch { throw frames.number == 1 ? BackupIssue.key : BackupIssue.invalid }
        }
        if metadata.version == 2 {
            guard try next() == Frames.schema else { throw BackupIssue.invalid }
        }
        var required: Set<String> = ["revisao", "marcos"]
        while true {
            let description = try next()
            if description.isEmpty { break }
            guard let fields = try? JSONSerialization.jsonObject(with: description) as? [String: Any],
                  Set(fields.keys).isSubset(of: ["kind", "name", "bytes", "modified"]),
                  let entry = try? JSONDecoder().decode(BackupEntry.self, from: description)
            else { throw BackupIssue.invalid }
            try entry.validate()
            if entry.kind == .records { required.remove(entry.name) }
            var left = entry.bytes
            if left == 0 { try visit(entry, Data()) }
            while left > 0 {
                let bytes = try next()
                guard Int64(bytes.count) == min(left, Int64(Frames.limit)) else { throw BackupIssue.invalid }
                try visit(entry, bytes)
                left -= Int64(bytes.count)
            }
        }
        guard required.isEmpty, (try file.read(upToCount: 1) ?? Data()).isEmpty
        else { throw BackupIssue.invalid }
        return Data(digest.finalize())
    }
}
