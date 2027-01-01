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
    /// Por conta, a foto que cada livro tinha na última leitura: a chave dela em `vistas`.
    private var fotos: [String: [String: String]] = [:]

    public init() {}

    public func limpar() {
        vistas.removeAll()
        ordem.removeAll()
        fotos.removeAll()
    }

    /// As leituras da biblioteca dizem a foto de cada livro. Trocada ou tirada, neste Mac ou em
    /// outro aparelho, a cópia da anterior sai; o mesmo com o livro que deixou a estante.
    public func acompanharCapas(
        _ consulta: String, _ resposta: RespostaDoServico, antes: String?, agora: String?
    ) {
        let (campo, identificador): (String, String)
        switch consulta {
        case "resumoDaBiblioteca": (campo, identificador) = ("livros", "id")
        case "leituraAtual": (campo, identificador) = ("livro", "id")
        case "sessaoDeLeitura": (campo, identificador) = ("sessao", "work_id")
        default: return
        }
        guard let conta = antes, conta == agora, case .dados(let dados) = resposta.resultado,
            let corpo = try? JSONSerialization.jsonObject(with: dados) as? [String: Any]
        else { return }
        let lista = corpo[campo] as? [[String: Any]]
        var daConta = fotos[conta] ?? [:]
        for livro in lista ?? (corpo[campo] as? [String: Any]).map({ [$0] }) ?? [] {
            // Sem o campo, o serviço não falou da foto.
            guard let id = livro[identificador] as? String, let foto = livro["photo_id"] else { continue }
            let chave = (foto as? String).flatMap(UUID.init(uuidString:)).map { "\(conta)/\($0.uuidString)" }
            if let anterior = daConta[id], anterior != chave { esquecer(anterior) }
            daConta[id] = chave
        }
        // Só a estante traz todos: quem não veio nela foi excluído.
        if consulta == "resumoDaBiblioteca", let lista {
            let presentes = Set(lista.compactMap { $0[identificador] as? String })
            for (id, chave) in daConta where !presentes.contains(id) {
                esquecer(chave)
                daConta[id] = nil
            }
        }
        fotos[conta] = daConta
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
            esquecer(chave)
        default:
            break
        }
        return resposta
    }

    private func esquecer(_ chave: String) {
        vistas.removeValue(forKey: chave)
        ordem.removeAll { $0 == chave }
    }
}
