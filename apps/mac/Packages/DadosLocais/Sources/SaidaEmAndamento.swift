import Foundation

/// A marca de uma saída confirmada e ainda não terminada. Quem fechar o app no meio a termina na
/// abertura seguinte, antes de qualquer tela.
public struct SaidaEmAndamento: Sendable {
    public struct Pendente: Sendable, Equatable {
        /// Nulo: não há cópia de conta a apagar, só o resto.
        public let titular: String?
    }

    private let arquivo: URL

    public init(pasta: URL) {
        arquivo = pasta.appendingPathComponent("saida-em-andamento")
    }

    public func pendente() -> Pendente? {
        guard FileManager.default.fileExists(atPath: arquivo.path) else { return nil }
        let texto = (try? String(contentsOf: arquivo, encoding: .utf8)) ?? ""
        return Pendente(titular: texto.isEmpty ? nil : texto)
    }

    public func anotar(_ titular: String?) throws {
        try FileManager.default.createDirectory(
            at: arquivo.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data((titular ?? "").utf8).write(to: arquivo, options: .atomic)
    }

    public func concluir() throws {
        do { try FileManager.default.removeItem(at: arquivo) }
        catch let falha as CocoaError where falha.code == .fileNoSuchFile {}
    }
}
