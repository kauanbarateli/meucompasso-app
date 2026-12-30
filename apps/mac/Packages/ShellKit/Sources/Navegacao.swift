import Foundation

public enum TipoDeNavegacao: Sendable {
    /// Link acionado.
    case clique
    /// `target=_blank` ou `window.open`.
    case janelaNova
    /// Carga do próprio app, script, redirecionamento ou recarga.
    case outra
    /// Voltar ou avançar para outro documento. Trocar de tela dentro da página não passa aqui.
    case historico
}

public enum DecisaoDeNavegacao: Sendable, Equatable {
    case permitir
    case abrirNoNavegador
    case recusar
}

/// Para onde cada navegação vai. Adaptado da política do app anterior: aqui não há origem
/// remota, então a janela só mostra o pacote.
public enum PoliticaDeNavegacao {
    public static func decidir(_ url: URL, tipo: TipoDeNavegacao, quadroPrincipal: Bool)
        -> DecisaoDeNavegacao
    {
        guard url.user == nil, url.password == nil else { return .recusar }
        switch url.scheme?.lowercased() {
        case Identidade.esquemaDoPacote:
            let doPacote = url.host == Identidade.hostDoPacote && url.port == nil
            // Voltar a um documento largado o reviveria, com o que estava escrito nele. E um pedido
            // de janela nova, carregado por cima desta, levaria o que está escrito agora.
            let naPropriaJanela = tipo != .historico && tipo != .janelaNova
            return doPacote && quadroPrincipal && naPropriaJanela ? .permitir : .recusar
        case "http", "https", "mailto":
            // Só o que veio de um link. Script que tenta levar a janela embora é recusado.
            let deUmLink = tipo == .clique || tipo == .janelaNova
            return deUmLink && quadroPrincipal ? .abrirNoNavegador : .recusar
        default:
            return .recusar
        }
    }
}

/// De quem a ponte aceita mensagem.
public enum Origem {
    public static func aceita(esquema: String, host: String, porta: Int, quadroPrincipal: Bool) -> Bool {
        quadroPrincipal && esquema == Identidade.esquemaDoPacote && host == Identidade.hostDoPacote
            && porta == 0
    }
}
