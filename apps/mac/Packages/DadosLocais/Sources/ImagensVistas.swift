import Foundation
import ShellKit

/// As miniaturas que a pessoa já viu, só na memória e por conta: sem internet, a capa continua na
/// tela. Com o serviço respondendo, ele decide; fechado o app ou trocada a conta, não sobra nada.
@MainActor
public final class ImagensVistas {
    private static let limite = 64
    private var vistas: [String: Data] = [:]
    /// Na ordem em que entraram: a primeira é a que sai.
    private var ordem: [String] = []

    public init() {}

    public func limpar() {
        vistas.removeAll()
        ordem.removeAll()
    }

    /// `antes` é a conta de quando o pedido saiu; `agora`, a de quando a resposta chegou.
    public func conferir(
        _ pedido: PedidoDoDrive, _ resposta: RespostaDoServico, antes: String?, agora: String?
    ) -> RespostaDoServico {
        guard case .lerImagem(let id) = pedido, let conta = antes, conta == agora else { return resposta }
        let chave = "\(conta)/\(id.uuidString)"
        switch resposta.resultado {
        case .dados(let dados):
            if vistas[chave] == nil {
                if ordem.count >= Self.limite { vistas.removeValue(forKey: ordem.removeFirst()) }
                ordem.append(chave)
            }
            vistas[chave] = dados
        case .falha(let codigo, _) where ["sem_internet", "sem_resposta"].contains(codigo):
            if let vista = vistas[chave] { return RespostaDoServico(.dados(vista)) }
        case .falha(let codigo, _) where codigo == "nao_encontrado":
            vistas.removeValue(forKey: chave)
            ordem.removeAll { $0 == chave }
        default:
            break
        }
        return resposta
    }
}
