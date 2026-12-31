import CryptoKit
import Foundation

/// Onde ficam, neste Mac, os dados de conta de um serviço. A cópia e a fila são escolhidas pela
/// conta, e dois serviços podem ter a mesma: sem separar, o que espera para ser enviado a um
/// sairia para o outro.
///
/// O serviço deste Mac continua na pasta e no Chaveiro de sempre, onde estão a cópia e a fila de
/// quem já usa o app. Cada serviço publicado tem os seus.
public struct DadosDoServico: Sendable, Equatable {
    public let pasta: URL
    /// Vazia no serviço deste Mac.
    private let marca: String

    public init(raiz: URL, origem: URL?) {
        guard let origem, let host = origem.host?.lowercased(), !["localhost", "127.0.0.1"].contains(host)
        else {
            (pasta, marca) = (raiz, "")
            return
        }
        let porta = origem.port.flatMap { $0 == 443 ? nil : ":\($0)" } ?? ""
        let resumo = SHA256.hash(data: Data("servico\u{0}\(host)\(porta)".utf8))
            .map { String(format: "%02x", $0) }.joined()
        marca = String(resumo.prefix(16))
        pasta = raiz.appendingPathComponent("servicos", isDirectory: true)
            .appendingPathComponent(marca, isDirectory: true)
    }

    /// O nome, no Chaveiro, das chaves da cópia. Sair de uma conta apaga todas as dela: com nomes
    /// separados, não apaga as que abrem a cópia guardada de outro serviço.
    public func servicoDasChaves(para identificador: String) -> String {
        "\(identificador).dados" + sufixo
    }

    /// O nome do acesso e do número deste Mac. O item que uma compilação criou não abre calado na
    /// seguinte: com nome próprio, o app do publicado começa pela entrada, e o acesso do serviço
    /// deste Mac fica guardado.
    public func servicoDoAcesso(para identificador: String) -> String {
        "\(identificador).sessao" + sufixo
    }

    private var sufixo: String { marca.isEmpty ? "" : ".\(marca)" }

    /// Verdadeiro na primeira abertura depois de o app passar a outro serviço: o que o sistema
    /// ainda tem agendado é do anterior.
    public func trocouDesdeAUltimaAbertura(_ preferencias: UserDefaults) -> Bool {
        let chave = "servico-dos-dados"
        let anterior = preferencias.string(forKey: chave) ?? ""
        preferencias.set(marca, forKey: chave)
        return anterior != marca
    }
}
