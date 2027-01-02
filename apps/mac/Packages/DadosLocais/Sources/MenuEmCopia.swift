import Foundation

/// O desenho do menu que a tela mostrou por último, cifrado na cópia da conta, para a próxima
/// abertura já montar o menu escolhido, antes de o serviço responder (ADR 0142). Só o que desenha.
public final class MenuEmCopia {
    public enum Falha: Error { case menuInvalido }

    private static let chave = "conta.menu"
    private let banco: BancoLocal

    public init(banco: BancoLocal) { self.banco = banco }

    /// Código fora das listas fechadas não entra, e o que estava guardado fica.
    public func guardar(_ dados: Data) throws {
        let menu = try JSONDecoder().decode(PreferenciaDoMenuEmCopia.self, from: dados)
        guard menu.valido else { throw Falha.menuInvalido }
        try banco.gravar(JSONEncoder().encode(menu), id: Self.chave)
    }

    /// Sem nada guardado, ou com um formato que este app não conhece mais, devolve nulo.
    public func ler() throws -> Data? {
        guard let dados = try banco.procurar(id: Self.chave),
              let menu = try? JSONDecoder().decode(PreferenciaDoMenuEmCopia.self, from: dados), menu.valido
        else { return nil }
        // Em ordem fixa: o mesmo menu sai sempre com os mesmos bytes.
        let gravador = JSONEncoder()
        gravador.outputFormatting = .sortedKeys
        return try gravador.encode(menu)
    }
}
