import Foundation

/// As áreas que a pessoa desativou, como o serviço disse por último. Ficam cifradas na cópia da
/// conta para valerem sem internet (MC23-01). Só os identificadores das áreas são guardados.
public final class AreasEmCopia {
    private struct Resposta: Decodable {
        struct Area: Decodable {
            let modulo: String
            let desativado: Bool
        }
        let modulos: [Area]
    }
    private struct Registro: Codable { let desativadas: [String] }

    private static let chave = "conta.areas.desativadas"
    private let banco: BancoLocal

    public init(banco: BancoLocal) { self.banco = banco }

    /// Só a resposta do serviço troca a lista.
    public func guardar(respostaDoServico dados: Data) throws {
        let desativadas = try JSONDecoder().decode(Resposta.self, from: dados)
            .modulos.filter(\.desativado).map(\.modulo)
        try banco.gravar(JSONEncoder().encode(Registro(desativadas: desativadas)), id: Self.chave)
    }

    /// Sem lista guardada, nenhuma área se dá por desativada.
    public func ler() throws -> [String] {
        guard let dados = try banco.procurar(id: Self.chave) else { return [] }
        return try JSONDecoder().decode(Registro.self, from: dados).desativadas
    }
}
