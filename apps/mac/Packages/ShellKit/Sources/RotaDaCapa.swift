import Foundation

/// A imagem de uma capa escolhida, ou o status com que a rota local responde sem ela.
public enum CapaDoServico: Sendable, Equatable {
    case imagem(Data, tipo: String)
    case semImagem(status: Int)
}

/// A rota local da capa, `pacote://app/api/v1/capas/{número}`: o mesmo caminho que o serviço dá
/// à página. Entra só o número da capa, nunca um endereço (ADR 0147).
public enum RotaDaCapa {
    /// Os números que o serviço aceita.
    public static let numeros = 1...2_147_483_647
    private static let caminho = "/api/v1/capas/"

    public static func numero(_ url: URL) -> Int? {
        guard url.scheme == Identidade.esquemaDoPacote, url.host == Identidade.hostDoPacote,
            url.port == nil, url.user == nil, url.query == nil, url.fragment == nil
        else { return nil }
        // Sem decodificar: um algarismo escrito como `%37` não é o endereço que o serviço dá.
        let pedido = url.path(percentEncoded: true)
        guard Expressao.casa(pedido, caminho + "[1-9][0-9]{0,9}"),
            let numero = Int(pedido.dropFirst(caminho.count)), numeros.contains(numero)
        else { return nil }
        return numero
    }
}
