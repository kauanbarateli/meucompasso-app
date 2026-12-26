import Foundation

public enum TipoDeNavegacao: Sendable {
    /// Link acionado.
    case clique
    /// `target=_blank` ou `window.open`.
    case janelaNova
    /// Carga do próprio app, script, redirecionamento, recarga ou histórico.
    case outra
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
            return doPacote && quadroPrincipal ? .permitir : .recusar
        case "http", "https", "mailto":
            // Só o que veio de um link. Script que tenta levar a janela embora é recusado.
            return tipo == .outra || !quadroPrincipal ? .recusar : .abrirNoNavegador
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
