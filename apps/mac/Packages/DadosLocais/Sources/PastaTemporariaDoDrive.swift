import Darwin
import Foundation
import os

final class PastaTemporariaDoDrive: Sendable {
    enum Recusa: Error {
        case pasta
        case trava
        case ocupada
        case backup
    }

    private static let registro = Logger(subsystem: "Drive", category: "Temporarios")

    static func registrar(_ codigo: String) {
        registro.notice("drive temporario codigo=\(codigo, privacy: .public)")
    }

    let raiz: URL
    let url: URL
    private let trava: Int32

    init(raiz: URL) throws {
        guard raiz.isFileURL else { throw Recusa.pasta }
        try Self.criarDiretorioPrivado(raiz, aceitarExistente: true)
        try Self.excluirDoBackup(raiz)

        let url = raiz.appendingPathComponent("processo-" + UUID().uuidString, isDirectory: true)
        let trava = try Self.comTravaDaRaiz(raiz) {
            try Self.limparAbandonadas(raiz)
            try Self.criarDiretorioPrivado(url, aceitarExistente: false)
            try Self.excluirDoBackup(url)
            let descritor = try Self.abrirTrava(url.appendingPathComponent(".trava"))
            guard flock(descritor, LOCK_EX | LOCK_NB) == 0 else {
                close(descritor)
                throw Recusa.trava
            }
            return descritor
        }
        self.raiz = raiz
        self.url = url
        self.trava = trava
    }

    deinit {
        // O fechamento libera a trava, inclusive quando o processo morre.
        close(trava)
    }

    func coordenar<T>(_ trabalho: () throws -> T) throws -> T {
        try Self.comTravaDaRaiz(raiz) {
            try Self.limparAbandonadas(raiz)
            return try trabalho()
        }
    }

    static func pastasDeProcesso(em raiz: URL) throws -> [URL] {
        let prefixo = "processo-"
        let itens = try FileManager.default.contentsOfDirectory(at: raiz, includingPropertiesForKeys: nil)
        return itens.filter { pasta in
            let nome = pasta.lastPathComponent
            guard nome.hasPrefix(prefixo), UUID(uuidString: String(nome.dropFirst(prefixo.count))) != nil
            else { return false }
            do {
                try verificarDiretorioPrivado(pasta)
                return true
            } catch {
                registrar("pasta_invalida")
                return false
            }
        }
    }

    /// Apaga o que processos que já morreram deixaram, sem criar pasta nova.
    static func recolher(_ raiz: URL) throws {
        guard FileManager.default.fileExists(atPath: raiz.path) else { return }
        try comTravaDaRaiz(raiz) { try limparAbandonadas(raiz) }
    }

    private static func limparAbandonadas(_ raiz: URL) throws {
        for pasta in try pastasDeProcesso(em: raiz) {
            do {
                let descritor = try abrirTrava(pasta.appendingPathComponent(".trava"))
                defer { close(descritor) }
                if flock(descritor, LOCK_EX | LOCK_NB) == 0 {
                    try FileManager.default.removeItem(at: pasta)
                } else if errno != EWOULDBLOCK {
                    registrar("trava_invalida")
                }
            } catch {
                registrar("pasta_nao_limpa")
            }
        }
    }

    private static func comTravaDaRaiz<T>(_ raiz: URL, _ trabalho: () throws -> T) throws -> T {
        let descritor = try abrirTrava(raiz.appendingPathComponent(".coordena"))
        defer { close(descritor) }
        let relogio = ContinuousClock()
        let vence = relogio.now + .seconds(2)
        while flock(descritor, LOCK_EX | LOCK_NB) != 0 {
            guard [EINTR, EWOULDBLOCK].contains(errno) else { throw Recusa.trava }
            guard relogio.now < vence else { throw Recusa.ocupada }
            Thread.sleep(forTimeInterval: 0.01)
        }
        return try trabalho()
    }

    private static func abrirTrava(_ url: URL) throws -> Int32 {
        let descritor = open(url.path, O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK, 0o600)
        var atributos = stat()
        guard descritor >= 0 else { throw Recusa.trava }
        guard fstat(descritor, &atributos) == 0, atributos.st_mode & S_IFMT == S_IFREG,
            atributos.st_mode & 0o777 == 0o600, atributos.st_uid == geteuid(), atributos.st_nlink == 1
        else {
            close(descritor)
            throw Recusa.trava
        }
        return descritor
    }

    private static func excluirDoBackup(_ endereco: URL) throws {
        do {
            var valores = URLResourceValues()
            valores.isExcludedFromBackup = true
            var pasta = endereco
            try pasta.setResourceValues(valores)
            pasta.removeCachedResourceValue(forKey: .isExcludedFromBackupKey)
            guard try pasta.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true
            else { throw Recusa.backup }
        } catch {
            throw Recusa.backup
        }
    }

    private static func criarDiretorioPrivado(_ url: URL, aceitarExistente: Bool) throws {
        if mkdir(url.path, 0o700) != 0 {
            guard aceitarExistente, errno == EEXIST else { throw Recusa.pasta }
        }
        try verificarDiretorioPrivado(url)
    }

    private static func verificarDiretorioPrivado(_ url: URL) throws {
        var atributos = stat()
        guard lstat(url.path, &atributos) == 0, atributos.st_mode & S_IFMT == S_IFDIR,
            atributos.st_mode & 0o777 == 0o700, atributos.st_uid == geteuid()
        else { throw Recusa.pasta }
    }
}
