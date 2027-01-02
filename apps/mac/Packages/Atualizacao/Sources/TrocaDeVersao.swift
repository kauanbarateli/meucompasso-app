import Foundation

/// O que fica guardado enquanto uma versão nova entra: o pacote baixado e a cópia da que está em
/// uso. A nova só apaga a anterior depois de abrir e ler os dados.
public struct TrocaDeVersao: Sendable {
    private let pasta: URL

    private struct Anotacao: Codable {
        let de: String
        let para: String
        let app: String
    }

    public init(pasta: URL) {
        self.pasta = pasta.appendingPathComponent("atualizacao", isDirectory: true)
    }

    private var anotacao: URL { pasta.appendingPathComponent("troca.json") }
    private var anteriores: URL { pasta.appendingPathComponent("anterior", isDirectory: true) }
    private var pacotes: URL { pasta.appendingPathComponent("pacotes", isDirectory: true) }

    public func lugarDoPacote(_ pacote: PacoteDaVersao) -> URL {
        pacotes.appendingPathComponent("\(pacote.versao)-\(pacote.compilacao).dmg")
    }

    /// Copia o app em uso e anota para qual versão se vai. Falhando, nada deve ser trocado.
    public func guardarAnterior(_ app: URL, de atual: Versao, para nova: Versao) throws {
        let arquivos = FileManager.default
        try? arquivos.removeItem(at: anotacao)
        try? arquivos.removeItem(at: anteriores)
        try arquivos.createDirectory(at: anteriores, withIntermediateDirectories: true)
        try arquivos.copyItem(at: app, to: anteriores.appendingPathComponent(app.lastPathComponent))
        let dita = Anotacao(de: atual.texto, para: nova.texto, app: app.lastPathComponent)
        try JSONEncoder().encode(dita).write(to: anotacao, options: .atomic)
    }

    private func lida() -> Anotacao? {
        (try? Data(contentsOf: anotacao)).flatMap { try? JSONDecoder().decode(Anotacao.self, from: $0) }
    }

    /// A cópia da versão de antes, se ainda há uma.
    public var anterior: URL? {
        guard let dita = lida() else { return nil }
        let app = anteriores.appendingPathComponent(dita.app)
        return FileManager.default.fileExists(atPath: app.path) ? app : nil
    }

    /// Chamado pela versão em uso depois de ler os dados. Só a versão para a qual se ia apaga a
    /// anterior: quem voltou, ou não chegou a trocar, mantém o que está guardado.
    public func concluir(_ atual: Versao) {
        guard let dita = lida(), dita.para == atual.texto else { return }
        let arquivos = FileManager.default
        try? arquivos.removeItem(at: anteriores)
        try? arquivos.removeItem(at: pacotes)
        try? arquivos.removeItem(at: anotacao)
    }
}
