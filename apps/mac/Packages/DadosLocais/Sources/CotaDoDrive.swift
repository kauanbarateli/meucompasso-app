import Foundation

struct CotaDoDrive: Sendable {
    enum Recusa: Error {
        case selecao
        case tamanho
        case aguardarVaga
        case disco
        case temporario
    }

    struct Reserva: Sendable {
        let arquivo: URL
        fileprivate let registro: URL
    }

    private struct Uso: Codable {
        var bytes: Int
        var copiando: Bool
    }

    static let maximoNaSelecao = 20
    static let maximoDeCopias = 3
    static let maximoDeBytes = 200_000_000
    static let minimoLivre = 1_000_000_000

    private let pasta: PastaTemporariaDoDrive
    private let espacoLivre: @Sendable (URL) throws -> Int

    init(pasta: PastaTemporariaDoDrive, espacoLivre: @escaping @Sendable (URL) throws -> Int = CotaDoDrive.livre) {
        self.pasta = pasta
        self.espacoLivre = espacoLivre
    }

    static func conferirSelecao(_ quantidade: Int) throws {
        guard (1...maximoNaSelecao).contains(quantidade) else { throw Recusa.selecao }
    }

    func reservar(bytes: Int, paraCopiar: Bool) throws -> Reserva {
        guard (1...Self.maximoDeBytes).contains(bytes) else { throw Recusa.tamanho }
        return try guardar {
            var total = bytes
            var copias = paraCopiar ? 1 : 0
            for processo in try PastaTemporariaDoDrive.pastasDeProcesso(em: pasta.raiz) {
                for registro in try FileManager.default.contentsOfDirectory(at: processo,
                    includingPropertiesForKeys: nil) where registro.pathExtension == "reserva" {
                    guard let uso = try? ler(registro) else {
                        PastaTemporariaDoDrive.registrar("reserva_invalida")
                        continue
                    }
                    total += uso.bytes
                    if uso.copiando { copias += 1 }
                    guard total <= Self.maximoDeBytes, copias <= Self.maximoDeCopias else {
                        throw Recusa.aguardarVaga
                    }
                }
            }
            // Conte inclusive a reserva ainda não gravada por outro processo.
            guard try espacoLivre(pasta.url) >= Self.minimoLivre + total else { throw Recusa.disco }
            let nome = UUID().uuidString
            let registro = pasta.url.appendingPathComponent(nome + ".reserva")
            try gravar(Uso(bytes: bytes, copiando: paraCopiar), em: registro)
            return Reserva(arquivo: pasta.url.appendingPathComponent(nome + ".dados"), registro: registro)
        }
    }

    func concluirCopia(_ reserva: Reserva) throws {
        try guardar {
            try conferirTitular(reserva)
            var uso = try ler(reserva.registro)
            uso.copiando = false
            try gravar(uso, em: reserva.registro)
        }
    }

    func liberar(_ reserva: Reserva) throws {
        try guardar {
            try conferirTitular(reserva)
            try removerSeExiste(reserva.arquivo)
            try removerSeExiste(reserva.registro)
        }
    }

    func devolver(_ reserva: Reserva) {
        Task.detached(priority: .utility) {
            for _ in 0..<3 {
                do {
                    try liberar(reserva)
                    return
                } catch Recusa.aguardarVaga {
                    try? await Task.sleep(for: .milliseconds(150))
                } catch {
                    break
                }
            }
            PastaTemporariaDoDrive.registrar("reserva_nao_liberada")
        }
    }

    private static func livre(_ endereco: URL) throws -> Int {
        var url = endereco
        url.removeCachedResourceValue(forKey: .volumeAvailableCapacityKey)
        guard let bytes = try url.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity
        else { throw Recusa.disco }
        return bytes
    }

    private func conferirTitular(_ reserva: Reserva) throws {
        guard reserva.registro.deletingLastPathComponent().path == pasta.url.path else { throw Recusa.temporario }
    }

    private func ler(_ registro: URL) throws -> Uso {
        let dados = try Data(contentsOf: registro)
        let uso = try JSONDecoder().decode(Uso.self, from: dados)
        guard (1...Self.maximoDeBytes).contains(uso.bytes) else { throw Recusa.temporario }
        return uso
    }

    private func gravar(_ uso: Uso, em registro: URL) throws {
        try JSONEncoder().encode(uso).write(to: registro, options: [.atomic])
    }

    private func removerSeExiste(_ url: URL) throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch let erro as CocoaError where erro.code == .fileNoSuchFile { }
    }

    private func guardar<T>(_ trabalho: () throws -> T) throws -> T {
        do { return try pasta.coordenar(trabalho) }
        catch let recusa as Recusa { throw recusa }
        catch PastaTemporariaDoDrive.Recusa.ocupada { throw Recusa.aguardarVaga }
        catch { throw Recusa.temporario }
    }
}
