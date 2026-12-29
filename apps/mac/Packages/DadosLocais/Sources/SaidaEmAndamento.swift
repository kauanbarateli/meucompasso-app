import Foundation

/// A marca de uma saída confirmada e ainda não terminada. A abertura seguinte a retoma, antes de
/// qualquer tela.
public struct SaidaEmAndamento: Sendable {
    public struct Pendente: Sendable, Equatable, Codable {
        /// Nulo: não há cópia de conta a apagar, só o resto.
        public let titular: String?
        /// O número que a pessoa confirmou. Nulo: ela viu que não dava para contar.
        public let confirmadas: Int?
        /// O acesso já saiu: nada novo pôde ser criado, e a limpeza vai até o fim sem perguntar.
        public let apagando: Bool

        public init(titular: String?, confirmadas: Int?, apagando: Bool) {
            (self.titular, self.confirmadas, self.apagando) = (titular, confirmadas, apagando)
        }
    }

    private let arquivo: URL

    public init(pasta: URL) {
        arquivo = pasta.appendingPathComponent("saida-em-andamento")
    }

    public func pendente() -> Pendente? {
        guard FileManager.default.fileExists(atPath: arquivo.path) else { return nil }
        let conteudo = (try? Data(contentsOf: arquivo)) ?? Data()
        if let pendente = try? JSONDecoder().decode(Pendente.self, from: conteudo) { return pendente }
        // Sem número legível, quem retoma conta e pergunta.
        let texto = String(decoding: conteudo, as: UTF8.self)
        return Pendente(titular: texto.isEmpty ? nil : texto, confirmadas: nil, apagando: false)
    }

    public func anotar(_ titular: String?, confirmadas: Int?, apagando: Bool) throws {
        try FileManager.default.createDirectory(
            at: arquivo.deletingLastPathComponent(), withIntermediateDirectories: true)
        let pendente = Pendente(titular: titular, confirmadas: confirmadas, apagando: apagando)
        try JSONEncoder().encode(pendente).write(to: arquivo, options: .atomic)
    }

    public func concluir() throws {
        do { try FileManager.default.removeItem(at: arquivo) }
        catch let falha as CocoaError where falha.code == .fileNoSuchFile {}
    }
}
